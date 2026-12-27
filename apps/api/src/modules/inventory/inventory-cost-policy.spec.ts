import { describe, expect, it, vi } from 'vitest';
import type { InventoryCostPolicyUpdate } from '@iranyaragh/contracts';
import { costPolicyInput } from './inventory-cost-policy.validation';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { RedactedLogger } from '../../common/redacted-logger';
const valid: InventoryCostPolicyUpdate = { method: null, expectedVersion: null, reason: 'بررسی روش' };
describe('Cost policy strict normalization', () => {
  it.each([null, 'FIFO', 'MOVING_WEIGHTED_AVERAGE'] as const)('preserves explicit method %s', method => {
    expect(costPolicyInput({ ...valid, method, reason: `  ${valid.reason}  ` })).toEqual({ ...valid, method });
  });
  it.each([{ method: undefined }, { method: 'AVERAGE' }, { method: '' }, { expectedVersion: undefined }, { expectedVersion: 0 }, { expectedVersion: 1.5 },
    { expectedVersion: 2147483647 }, { reason: '' }, { reason: ' ' }, { reason: '<script>' }, { reason: 'bad\ntext' }, { reason: 'bad\u202etext' }, { reason: 'x'.repeat(501) }])('rejects invalid explicit input %j', patch => {
    expect(() => costPolicyInput({ ...valid, ...patch } as InventoryCostPolicyUpdate)).toThrow();
  });
  it('read failure returns an unavailable state, never a blank/zero valuation or raw diagnostics', async () => {
    const log = vi.spyOn(RedactedLogger.prototype, 'event').mockImplementation(() => undefined);
    const database = { inventoryCostPolicyRevision: { findFirst: async () => { throw new Error('private connection/credential diagnostic'); } } } as unknown as PrismaService;
    const service = new InventoryCostPolicyService(database, {} as AuditLogService);
    await expect(service.read()).rejects.toMatchObject({ response: { code: 'INVENTORY_COST_POLICY_UNAVAILABLE' } });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private'); log.mockRestore();
  });
  it.each([['', 'tracked'], ['operator', ''], ['operator', 'x'.repeat(101)]])('rejects missing actor/correlation before database access', async (actor, requestId) => {
    const transaction = vi.fn();
    const service = new InventoryCostPolicyService({ $transaction: transaction } as unknown as PrismaService, {} as AuditLogService);
    await expect(service.revise(actor, requestId, valid, 'key')).rejects.toMatchObject({ response: { code: 'INVENTORY_COST_POLICY_UNAVAILABLE' } });
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('Inventory cost policy revision transaction and scoped posting orchestration',()=>{
  const selected:InventoryCostPolicyUpdate={ method:'FIFO',expectedVersion:null,reason:'روش مصوب' };
  const make=()=>{
    const row={id:'revision',version:1,method:'FIFO',createdAt:new Date('2026-01-01T00:00:00Z')};
    const tx={ $executeRaw:vi.fn(async()=>0),
      inventoryCostPolicyRevision:{findFirst:vi.fn(async()=>null as typeof row|null),create:vi.fn(async()=>row)},
      inventoryCostPolicyCommand:{findUnique:vi.fn(async()=>null as {payloadHash:string;revision:typeof row}|null),create:vi.fn(async()=>({}))},
      inventoryCostPosting:{findUnique:vi.fn(async()=>null)},inventoryBalance:{findUnique:vi.fn(async()=>null)},
    };
    const db={ $transaction:vi.fn(async (operation:(value:typeof tx)=>unknown)=>operation(tx)),inventoryCostPolicyRevision:{findFirst:vi.fn(async()=>row)} };
    const audit={record:vi.fn(async()=>undefined)};
    const service=new InventoryCostPolicyService(db as unknown as PrismaService,audit as unknown as AuditLogService);
    return {tx,db,audit,row,service};
  };
  it('records an authored immutable selection and read projects only public values',async()=>{
    const h=make();
    expect(await h.service.revise('staff','req',selected,'stable-key')).toMatchObject({policy:{id:'revision',version:1,method:'FIFO'},valuationEnabled:false});
    expect(h.tx.$executeRaw).toHaveBeenCalled();
    expect(h.tx.inventoryCostPolicyRevision.create).toHaveBeenCalledWith({data:{method:'FIFO',reason:selected.reason,version:1,actorId:'staff',requestId:'req'}});
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action:'inventory.cost_policy.revised',after:{version:1,method:'FIFO',valuationEnabled:false} }),h.tx);
    const current=await h.service.read();expect(current.policy).toEqual({id:'revision',version:1,method:'FIFO',createdAt:'2026-01-01T00:00:00.000Z'});
    expect(JSON.stringify(current)).not.toContain(selected.reason);
    expect(h.db.$transaction).toHaveBeenCalledWith(expect.any(Function),expect.objectContaining({isolationLevel:'Serializable'}));
  });
  it('rejects stale version and mismatched replay; same command replays historical evidence without another write',async()=>{
    const h=make();await h.service.revise('staff','req',selected,'stable-key');
    const payloadHash=(h.tx.inventoryCostPolicyCommand.create.mock.calls as unknown as Array<[{data:{payloadHash:string}}]>)[0][0].data.payloadHash;
    h.tx.inventoryCostPolicyCommand.findUnique.mockResolvedValueOnce({payloadHash,revision:h.row});
    await expect(h.service.revise('staff','req-replay',selected,'stable-key')).resolves.toMatchObject({policy:{version:1}});
    expect(h.tx.inventoryCostPolicyRevision.create).toHaveBeenCalledTimes(1);
    h.tx.inventoryCostPolicyCommand.findUnique.mockResolvedValueOnce({payloadHash,revision:h.row});
    await expect(h.service.revise('staff','req',{...selected,method:'MOVING_WEIGHTED_AVERAGE'},'stable-key')).rejects.toMatchObject({response:{code:'IDEMPOTENCY_CONFLICT'}});
    h.tx.inventoryCostPolicyRevision.findFirst.mockResolvedValueOnce(h.row);
    await expect(h.service.revise('staff','req',selected,'other-key')).rejects.toMatchObject({response:{code:'STALE_VERSION'}});
    expect(h.tx.inventoryCostPolicyRevision.create).toHaveBeenCalledTimes(1);
  });
  it('posting uses serializable DB scope and locks policy only on approval, never trusts invalid IDs or permissions',async()=>{
    const h=make();
    const principal={userId:'staff',sessionId:'s',tokenId:'t',authenticationLevel:'STAFF_MFA' as const,authenticatedAt:new Date(),accessExpiresAt:new Date(),permissions:new Set(['settings.manage','inventory.read','reports.read','pricing.read'])};
    const scope={warehouseId:'wh',locationId:'loc',variantId:'variant'};
    await expect(h.service.posting({...principal,permissions:new Set()},scope,'req')).rejects.toThrow();
    expect(h.db.$transaction).not.toHaveBeenCalled();
    await expect(h.service.posting(principal,scope,'req')).resolves.toMatchObject({state:'BLOCKED',reason:'BALANCE_REQUIRED'});
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
    try {
      await expect(h.service.posting(principal,{...scope,approval:'a'.repeat(64)},'req')).rejects.toMatchObject({response:{code:'STALE_VERSION'}});
      expect(h.tx.$executeRaw).toHaveBeenCalledTimes(1);
    } finally {vi.unstubAllEnvs();}
  });
  it('reads authorized history in a bounded repeatable-read transaction and redacts backend failures',async()=>{
    const h=make();
    const principal={userId:'staff',sessionId:'s',tokenId:'t',authenticationLevel:'STAFF_MFA' as const,authenticatedAt:new Date(),accessExpiresAt:new Date(),permissions:new Set(['settings.manage','inventory.read','reports.read','pricing.read'])};
    const scope={warehouseId:'wh',locationId:'loc',variantId:'variant'};
    await expect(h.service.history({...principal,permissions:new Set()},scope)).rejects.toThrow();
    expect(h.db.$transaction).not.toHaveBeenCalled();
    await expect(h.service.history(principal,scope)).resolves.toEqual({scope,balance:null,latestSequence:null,items:[],nextBeforeSequence:null});
    expect(h.db.$transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:'RepeatableRead',maxWait:2000,timeout:5000});
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    expect(h.audit.record).not.toHaveBeenCalled();
    const log=vi.spyOn(RedactedLogger.prototype,'event').mockImplementation(()=>undefined);
    try {
      h.db.$transaction.mockRejectedValueOnce(new Error('private database failure'));
      await expect(h.service.history(principal,scope)).rejects.toMatchObject({response:{code:'INVENTORY_COST_POLICY_UNAVAILABLE'}});
      expect(JSON.stringify(log.mock.calls)).not.toContain('private database failure');
    } finally {log.mockRestore();}
  });
});
