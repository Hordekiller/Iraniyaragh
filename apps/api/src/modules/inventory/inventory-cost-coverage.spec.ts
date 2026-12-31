import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { costCoverageQuery, projectCoverage, readCostCoverage } from './inventory-cost-coverage';
import { costPosting } from './inventory-cost-posting';
import { costPolicySchemas } from './inventory-cost-policy.openapi';

vi.mock('./inventory-cost-posting', () => ({ costPosting: vi.fn() }));
const principal = { authenticationLevel: 'STAFF_MFA', permissions: new Set(['settings.manage','reports.read','inventory.read','pricing.read']) } as AuthPrincipalContext;
const scope = { warehouseId:'wh', variantId:'var' };
const row = (id = 'one') => ({ id, warehouseId:'wh', locationId:'loc', variantId:'var', onHand:3,
  location:{ code:'shelf' }, variant:{ sku:'sku', inventoryUnit:'PIECE', product:{name:'Fixture product'} } });
const posted = { sequence:2, version:1, method:'FIFO' as const, quantity:3, remainingIrr:'9223372036854775807',
  acquiredIrr:'9223372036854775807', cogsIrr:'0', postedAt:'2026-12-31T00:00:00.000Z', opening:false, evidencedOpening:false };
const current = { state:'BLOCKED', reason:'CURRENT', posted };
const unknown = { state:'BLOCKED', reason:'OPENING_EVIDENCE_REQUIRED', posted };
const preview = { state:'DISABLED', approval:null, method:'MOVING_WEIGHTED_AVERAGE' as const, version:2,
  remainingIrr:'11', acquiredIrr:'14', cogsIrr:'3', opening:false, evidencedOpening:false, posted:null };

describe('Private current inventory cost coverage', () => {
  beforeEach(() => vi.mocked(costPosting).mockReset());
  it('requires all four permissions and current staff MFA before reading', () => {
    expect(costCoverageQuery(principal, scope)).toEqual({ scope, afterBalanceId:undefined });
    expect(costCoverageQuery(principal, { warehouseId:'wh' }).scope.variantId).toBeNull();
    for (const key of principal.permissions) {
      expect(() => costCoverageQuery({ ...principal, permissions:new Set([...principal.permissions].filter(permission => permission !== key)) },scope)).toThrow();
    }
    expect(() => costCoverageQuery({...principal,authenticationLevel:'CUSTOMER_OTP'},scope)).toThrow();
  });
  it.each([{}, {warehouseId:''}, {warehouseId:'wh\n'}, {warehouseId:'wh', variantId:['var']},
    {warehouseId:'wh', afterBalanceId:'*'}, {...scope, approval:'a'.repeat(64)}, {...scope, historyVerified:true},
    {...scope, size:100}, null])('rejects unsafe or unbounded query %j', (query) => {
      expect(() => costCoverageQuery(principal, query as Record<string,unknown>)).toThrow();
    });
  it('documents the actual null method of an unvalued coverage item', () => {
    expect(costPolicySchemas.coverage).toMatchObject({ properties: { data: { properties: { items: { items: {
      properties: { method: { nullable: true, enum: ['FIFO', 'MOVING_WEIGHTED_AVERAGE', null] } },
    } } } } } });
    expect(projectCoverage(row(),unknown).method).toBeNull();
  });
  it('recognizes a current immutable posting and a separate verified WAC preview', () => {
    expect(projectCoverage(row(),current)).toMatchObject({status:'POSTED_CURRENT',knownQuantity:3,unvaluedQuantity:0,
      remainingIrr:posted.remainingIrr,method:'FIFO',policyVersion:1,reason:null});
    expect(projectCoverage(row(),preview)).toMatchObject({status:'VERIFIED_PREVIEW',knownQuantity:3,unvaluedQuantity:0,
      remainingIrr:'11',method:'MOVING_WEIGHTED_AVERAGE',policyVersion:2,reason:null});
    expect(projectCoverage(row(),{...preview,state:'READY',approval:'a'.repeat(64)})).not.toHaveProperty('approval');
  });
  it('never uses a stale or blocked prior posting as current cost, and does not invent zero cost', () => {
    for (const result of [unknown,{...current,posted:{...posted,quantity:2}}, {state:'POSTED',posted}]) {
      expect(projectCoverage(row(),result)).toMatchObject({status:'EVIDENCE_REQUIRED',knownQuantity:0,unvaluedQuantity:3,
        remainingIrr:null,method:null,policyVersion:null});
    }
    expect(projectCoverage({...row(),onHand:0},unknown)).toMatchObject({onHand:0,remainingIrr:null});
  });
  it('reads a bounded page in scope and calls the existing cost verifier with no approval or historical attestation', async () => {
    const rows=['a','b','c','d','e','f'].map(row);
    const findMany=vi.fn(async()=>rows);
    const tx={inventoryBalance:{findMany}} as unknown as Prisma.TransactionClient;
    const audit={record:vi.fn()} as unknown as AuditLogService;
    vi.mocked(costPosting).mockResolvedValueOnce(current).mockResolvedValueOnce(current)
      .mockResolvedValueOnce(preview).mockResolvedValue(unknown);
    const page=await readCostCoverage(tx,costCoverageQuery(principal,{...scope,afterBalanceId:'prior'}),'operator','req',audit);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{warehouseId:'wh',variantId:'var',id:{gt:'prior'}},orderBy:{id:'asc'},take:6,
      select:expect.objectContaining({variant:{select:{sku:true,inventoryUnit:true,product:{select:{name:true}}}}}),
    }));
    expect(costPosting).toHaveBeenCalledTimes(5);
    for (const call of vi.mocked(costPosting).mock.calls) {
      expect(call).toEqual([tx,{warehouseId:'wh',locationId:'loc',variantId:'var'},'operator','req',audit]);
    }
    expect(audit.record).not.toHaveBeenCalled();
    expect(page).toMatchObject({valuationEnabled:false,currency:'IRR',postedPageSubtotalIrr:'18446744073709551614',
      previewPageSubtotalIrr:'11',evidenceRequiredPageCount:2,nextAfterBalanceId:'e'});
    expect(page.items.map(item=>item.balanceId)).toEqual(['a','b','c','d','e']);
    expect(page.items[3].remainingIrr).toBeNull();
    expect(JSON.stringify(page)).not.toMatch(/acquiredIrr|cogsIrr|approval|costPrice/);
  });
  it('returns null rather than zero for totals with no defensible amount, including an empty snapshot', async () => {
    const findMany=vi.fn().mockResolvedValueOnce([row()]).mockResolvedValueOnce([]);
    const tx={inventoryBalance:{findMany}} as unknown as Prisma.TransactionClient;
    const audit={} as AuditLogService;
    vi.mocked(costPosting).mockResolvedValue(unknown);
    for (const count of [1,0]) {
      const page=await readCostCoverage(tx,costCoverageQuery(principal,{warehouseId:'wh'}),'operator','req',audit);
      expect(page).toMatchObject({postedPageSubtotalIrr:null,previewPageSubtotalIrr:null,evidenceRequiredPageCount:count,nextAfterBalanceId:null});
    }
  });
});
