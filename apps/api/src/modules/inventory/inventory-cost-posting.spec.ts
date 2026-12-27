import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InventoryCostPosting, Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { costPosting, postingScope } from './inventory-cost-posting';
import { evidencedOpening } from './inventory-opening-evidence';
import type { movementFields } from './receipt-cost-evidence-page';
type Row=Prisma.InventoryMovementGetPayload<{select:typeof movementFields}>;
const scope={warehouseId:'wh',locationId:'loc',variantId:'variant'};
const principal:AuthPrincipalContext={userId:'actor',sessionId:'session',tokenId:'token',authenticationLevel:'STAFF_MFA',
  authenticatedAt:new Date(),accessExpiresAt:new Date(Date.now()+60_000),permissions:new Set(['settings.manage','inventory.read','reports.read','pricing.read'])};
const date=(second:number)=>new Date(Date.UTC(2026,0,1,0,0,second));
function receipt(id:string,second:number,before:number,quantity:number,cost:bigint):Row {
  return {...scope,id,type:'RECEIPT',createdAt:date(second),quantity,beforeOnHand:before,afterOnHand:before+quantity,referenceType:'PurchaseReceiptLine',referenceId:'line-'+id,
    purchaseReceiptLine:{id:'line-'+id,receiptId:'receipt-'+id,purchaseOrderItemId:'item-'+id,locationId:scope.locationId,quantity,movementId:id,
      location:{warehouseId:scope.warehouseId},receipt:{id:'receipt-'+id,purchaseOrderId:'po-'+id,warehouseId:scope.warehouseId,externalReference:'invoice-'+id,receivedAt:date(second)},
      purchaseOrderItem:{id:'item-'+id,purchaseOrderId:'po-'+id,variantId:scope.variantId,orderedQty:quantity,receivedQty:quantity,unitCost:cost,
        purchaseOrder:{id:'po-'+id,warehouseId:scope.warehouseId,status:'RECEIVED'}}}};
}
function sale(id:string,second:number,before:number,quantity:number):Row {
  return {...scope,id,type:'SALE',createdAt:date(second),quantity:-quantity,beforeOnHand:before,afterOnHand:before-quantity,referenceType:'order',referenceId:'order-'+id,purchaseReceiptLine:null};
}
type Reservation={id:string;orderId:string|null;quantity:number};
type Balance={id:string;onHand:number;available:number;reserved:number;version:number};
type Policy={version:number;method:'FIFO'|'MOVING_WEIGHTED_AVERAGE'|null};
function harness() {
  const state:{balance:Balance|null;policy:Policy|null;rows:Row[];consumed:Reservation[];posted:InventoryCostPosting[];writeAt:Date}={
    balance:{id:'balance',onHand:0,available:0,reserved:0,version:0},policy:{version:1,method:'FIFO'},rows:[],consumed:[],posted:[],writeAt:date(0)};
  const selectOpening=()=>state.posted.filter(p=>p.opening).at(-1)??null;
  const mock={
    inventoryBalance:{findUnique:vi.fn(async()=>state.balance)},
    inventoryCostPolicyRevision:{findFirst:vi.fn(async()=>state.policy)},
    inventoryMovement:{findMany:vi.fn(async()=>state.rows),findFirst:vi.fn(async()=>null as {id:string}|null),fields:{afterOnHand:'afterOnHand'}},
    stockReservation:{findMany:vi.fn(async()=>state.consumed),count:vi.fn(async()=>0)},
    purchaseReceiptLine:{groupBy:vi.fn(async()=>state.rows.flatMap(row=>row.purchaseReceiptLine?[{
      purchaseOrderItemId:row.purchaseReceiptLine.purchaseOrderItem.id,_sum:{quantity:row.purchaseReceiptLine.quantity},
    }]:[]))},
    inventoryCostPosting:{
      findUnique:vi.fn(async ({where}:{where:{commandKey:string}})=>state.posted.find(p=>p.commandKey===where.commandKey)??null),
      findFirst:vi.fn(async()=>state.posted.at(-1)??null),
      findFirstOrThrow:vi.fn(async()=>{const p=selectOpening();if(!p)throw Error('Missing opening invariant');return p;}),
      create:vi.fn(async ({data}:{data:Omit<InventoryCostPosting,'id'|'createdAt'>})=>{
        const row={...data,id:'posting-'+state.posted.length,createdAt:state.writeAt};state.posted.push(row);return row;
      }),
    },
    stocktakeItem:{findUnique:vi.fn(async()=>({id:'count',stocktakeId:'stocktake',locationId:scope.locationId,variantId:scope.variantId,
      expectedQty:2,countedQty:2,difference:0,movementId:null,countedAt:date(30),countedById:'counter',
      stocktake:{id:'stocktake',warehouseId:scope.warehouseId,status:'COMPLETED',approvedById:'approver',completedAt:date(31)}}))},
    auditLog:{findMany:vi.fn(async (query: {where:{action:string;entityId?:string|{in:string[]}}})=>{
      const action=query.where.action;
      if(action==='stocktake.approved')return [{id:'count-audit',createdAt:date(31)}];
      const ids=typeof query.where.entityId==='object'?query.where.entityId.in:[];
      if(action==='inventory.balance.changed')return state.rows.filter(r=>ids.includes(r.id)).map(r=>({id:'audit-'+r.id,entityId:r.id,actorId:'staff',
        metadata:{type:'RECEIPT',receiptId:r.purchaseReceiptLine?.receiptId,...scope,quantity:r.quantity,beforeOnHand:r.beforeOnHand,afterOnHand:r.afterOnHand}}));
      return state.consumed.filter(r=>ids.includes(r.id)).map(r=>{
        const movement=state.rows.find(m=>m.referenceId===r.orderId)!;
        return {id:'audit-'+r.id,entityId:r.id,before:{onHand:movement.beforeOnHand},after:{onHand:movement.afterOnHand},metadata:{orderId:r.orderId}};
      });
    })},
  };
  const tx=mock as unknown as Prisma.TransactionClient;
  const audit={record:vi.fn(async()=>undefined)};
  const run=(approval?:string,itemId?:string)=>costPosting(tx,scope,'actor','request',audit as unknown as AuditLogService,approval,itemId);
  const move=(rows:Row[],consumed:Reservation[]=[],writeAt=date(40))=>{
    const onHand=rows.at(-1)?.afterOnHand??0;
    state.rows=rows;state.consumed=consumed;state.balance={id:'balance',onHand,available:onHand,reserved:0,version:state.rows.length};state.writeAt=writeAt;
  };
  const confirm=async(itemId?:string)=>{
    const preview=await run(undefined,itemId);
    if(!('approval' in preview)||!preview.approval)throw Error('Expected review fingerprint');
    return run(preview.approval,itemId);
  };
  return {state,tx,mock,audit,run,move,confirm};
}

afterEach(()=>vi.unstubAllEnvs());
describe('Scoped posting input permission and validation',()=>{
  it('requires all current financial permissions and staff MFA',()=>{
    for(const missing of principal.permissions)expect(()=>postingScope({...principal,permissions:new Set([...principal.permissions].filter(p=>p!==missing))},scope)).toThrow();
    expect(()=>postingScope({...principal,authenticationLevel:'CUSTOMER_OTP'},scope)).toThrow();
    expect(postingScope(principal,scope)).toEqual(scope);
  });
  it.each([null,{}, {...scope,extra:'fake'}, {...scope,variantId:'x\n'}, {...scope,warehouseId:3}, {...scope,approval:'bad'},
    {...scope,approval:'a'.repeat(64)+'\n'}, {...scope,openingStocktakeItemId:'count'}, {...scope,historyVerified:true},
    {...scope,openingStocktakeItemId:'count\n',historyVerified:true}, {...scope,openingStocktakeItemId:'count',historyVerified:false}])('rejects invalid input %#',input=>{
    expect(()=>postingScope(principal,input as Parameters<typeof postingScope>[1])).toThrow();
  });
  it('preserves exact scope for explicit history attestation',()=>{
    expect(postingScope(principal,{...scope,openingStocktakeItemId:'count',historyVerified:true,approval:'a'.repeat(64)})).toEqual(scope);
  });
});
describe('Cost posting review and exact mutation',()=>{
  it('defaults off, requires current fingerprint, preserves idempotent retry and blocks subsequent no-op',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','false');
    expect(await h.run()).toMatchObject({state:'DISABLED',approval:null,remainingIrr:'0'});
    await expect(h.run('a'.repeat(64))).rejects.toThrow();expect(h.mock.inventoryCostPosting.create).not.toHaveBeenCalled();
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
    const p=await h.run();if(!('approval'in p)||!p.approval)throw Error('missing fingerprint');
    await expect(h.run('b'.repeat(64))).rejects.toThrow();
    const posted=await h.run(p.approval);expect(posted).toMatchObject({posted:{opening:true,sequence:1,remainingIrr:'0'}});
    expect(await h.run(p.approval)).toEqual(posted);expect(h.audit.record).toHaveBeenCalledTimes(1);
    expect(await h.run()).toMatchObject({state:'BLOCKED',reason:'CURRENT'});
    expect(await h.run(undefined,'count')).toMatchObject({reason:'OPENING_ALREADY_POSTED'});
  });
  it('rejects missing balances/policies, overlong history, mismatched consumption and unapproved opening',async()=>{
    const h=harness();h.state.balance=null;
    expect(await h.run()).toMatchObject({reason:'BALANCE_REQUIRED'});
    h.move([]);h.state.policy=null;expect(await h.run()).toMatchObject({reason:'METHOD_REQUIRED'});h.state.policy={version:1,method:'FIFO'};
    h.move(Array.from({length:1001},(_,i)=>receipt(String(i),i,i,1,1n)));expect(await h.run()).toMatchObject({reason:'HISTORY_LIMIT'});
    h.move([sale('s',1,1,1)]);expect(await h.run()).toMatchObject({reason:'SALE_EVIDENCE_REQUIRED'});
    h.move([],[{id:'extra',orderId:'o',quantity:1}]);expect(await h.run()).toMatchObject({reason:'UNMATCHED_CONSUMPTION'});
    h.move([]);h.mock.stockReservation.count.mockResolvedValueOnce(1);
    expect(await h.run()).toMatchObject({reason:'OPENING_RESERVATION_REQUIRED'});
    h.move([receipt('r',1,0,2,5n)]);expect(await h.run()).toMatchObject({reason:'OPENING_EVIDENCE_REQUIRED'});
    await expect(h.run('a'.repeat(64))).rejects.toThrow();
  });
  it('computes witnessed FIFO increments, source changes and empty method switch',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');await h.confirm();
    const rows=[receipt('r',10,0,2,5n),receipt('s',20,2,2,10n),sale('issue',30,4,3)];
    h.move(rows,[{id:'reserve',orderId:'order-issue',quantity:3}]);
    expect(await h.confirm()).toMatchObject({posted:{sequence:2,remainingIrr:'10',acquiredIrr:'30',cogsIrr:'20'}});
    h.state.policy={version:2,method:'MOVING_WEIGHTED_AVERAGE'};
    expect(await h.run()).toMatchObject({reason:'OPENING_EVIDENCE_REQUIRED'});
    h.move([...rows,sale('last',50,1,1)],[...h.state.consumed,{id:'reserve-last',orderId:'order-last',quantity:1}],date(60));
    expect(await h.confirm()).toMatchObject({posted:{method:'FIFO',remainingIrr:'0',cogsIrr:'10'}});
    expect(await h.confirm()).toMatchObject({posted:{method:'MOVING_WEIGHTED_AVERAGE',opening:true,remainingIrr:'0'}});
    h.move([receipt('replacement',10,0,2,5n),...h.state.rows.slice(1)],h.state.consumed);
    expect(await h.run()).toMatchObject({reason:'SOURCE_CHANGED'});
  });
  it('blocks malformed physical changes attributed to reservation or release without creating ledger entries',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');await h.confirm();
    h.mock.inventoryMovement.findFirst.mockResolvedValueOnce({id:'malformed'});
    expect(await h.run()).toMatchObject({state:'BLOCKED',reason:'NONPHYSICAL_MOVEMENT_MISMATCH'});
    expect(h.mock.inventoryCostPosting.create).toHaveBeenCalledTimes(1);
  });
  it('blocks receipt totals that disagree with the PO and missing transaction audits after a zero opening',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');await h.confirm();
    h.move([receipt('r',10,0,2,5n)]);
    h.mock.purchaseReceiptLine.groupBy.mockResolvedValueOnce([{purchaseOrderItemId:'item-r',_sum:{quantity:3}}]);
    expect(await h.run()).toMatchObject({reason:'RECEIPT_TOTAL_MISMATCH'});
    h.mock.auditLog.findMany.mockResolvedValueOnce([]);
    expect(await h.run()).toMatchObject({reason:'MOVEMENT_SOURCE_AUDIT_REQUIRED'});
    expect(h.mock.inventoryCostPosting.create).toHaveBeenCalledTimes(1);
    expect(await h.confirm()).toMatchObject({posted:{remainingIrr:'10'}});
    h.mock.auditLog.findMany.mockResolvedValueOnce([]);
    expect(await h.run()).toMatchObject({reason:'MOVEMENT_SOURCE_AUDIT_REQUIRED'});
  });
  it('never assigns unsupported adjustments or missing sale attribution',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');await h.confirm();
    const unknown={...receipt('unsupported',10,0,1,1n),type:'ADJUSTMENT_IN' as const,purchaseReceiptLine:null};
    h.move([unknown]);expect(await h.run()).toMatchObject({reason:'MOVEMENT_ATTRIBUTION_POLICY_REQUIRED'});
    expect(h.mock.inventoryCostPosting.create).toHaveBeenCalledTimes(1);
  });
  it('carries forward exact historical asset value without emitting old financial movement entries; rechecks immutable evidence',async()=>{
    const h=harness();vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
    h.move([receipt('a',1,0,2,5n),receipt('b',2,2,2,10n),sale('issue',3,4,2)],[{id:'reserve',orderId:'order-issue',quantity:2}]);
    expect(await h.confirm('count')).toMatchObject({posted:{opening:true,evidencedOpening:true,remainingIrr:'20',acquiredIrr:'20',cogsIrr:'0'}});
    expect(h.state.posted[0].entries).toEqual([]);
    h.move([...h.state.rows,sale('later',50,2,1)],[...h.state.consumed,{id:'later',orderId:'order-later',quantity:1}],date(60));
    expect(await h.confirm()).toMatchObject({posted:{remainingIrr:'10',acquiredIrr:'0',cogsIrr:'10'}});
    h.mock.stocktakeItem.findUnique.mockResolvedValueOnce(null as unknown as Awaited<ReturnType<typeof h.mock.stocktakeItem.findUnique>>);
    expect(await h.run()).toMatchObject({reason:'OPENING_SOURCE_CHANGED'});
  });
});
describe('Historical proof validator fail-closed paths',()=>{
  const selected=[receipt('a',1,0,3,5n),sale('issue',2,3,1)];
  const reservations=[{id:'reserve',orderId:'order-issue',quantity:1}];
  const proof=async(h:ReturnType<typeof harness>,rows=selected,consumed=reservations)=>evidencedOpening(h.tx,scope,'count',2,rows,consumed);
  it('returns stable evidence digest and rejects missing movement history',async()=>{
    const h=harness();h.move(selected,reservations);
    expect(await proof(h)).toMatchObject({digest:expect.stringMatching(/^[a-f0-9]{64}$/),countedAt:date(30)});
    h.mock.inventoryMovement.findFirst.mockResolvedValueOnce({id:'invalid'});
    expect(await proof(h)).toBeNull();
    expect(await proof(h,[])).toBeNull();
    expect(await proof(h,Array.from({length:1001},()=>selected[0]))).toBeNull();
  });
  it.each([
    {locationId:'wrong'}, {variantId:'wrong'}, {countedQty:9},{expectedQty:9},{difference:1},{movementId:'changed'},{countedAt:date(0)},{countedById:''},
  ])('rejects wrong or ambiguous actual stocktake membership %#',async patch=>{
    const h=harness();h.move(selected,reservations);const original=await h.mock.stocktakeItem.findUnique();
    h.mock.stocktakeItem.findUnique.mockResolvedValueOnce({...original,...patch});expect(await proof(h)).toBeNull();
  });
  it('rejects unapproved parent count, missing count audit, and absent or altered source audits',async()=>{
    const h=harness();h.move(selected,reservations);const original=await h.mock.stocktakeItem.findUnique();
    h.mock.stocktakeItem.findUnique.mockResolvedValueOnce({...original,stocktake:{...original.stocktake,status:'REVIEW'}});
    expect(await proof(h)).toBeNull();
    h.mock.auditLog.findMany.mockResolvedValueOnce([]);expect(await proof(h)).toBeNull();
    h.mock.auditLog.findMany.mockResolvedValueOnce([{id:'count-audit',createdAt:date(31)}]).mockResolvedValueOnce([]);
    expect(await proof(h)).toBeNull();
    h.mock.auditLog.findMany.mockResolvedValueOnce([{id:'count-audit',createdAt:date(31)}]).mockResolvedValueOnce([{id:'audit',entityId:'a',actorId:'staff',metadata:{type:'RECEIPT'}}]);
    expect(await proof(h)).toBeNull();
    expect(await proof(h,selected,[])).toBeNull();
  });
  it('rejects blank purchase references and unmatched sale proof',async()=>{
    const h=harness();h.move(selected,reservations);
    const bad=structuredClone(selected);bad[0].purchaseReceiptLine!.receipt.externalReference=' ';
    expect(await proof(h,bad)).toBeNull();
    const firstResults=await Promise.all([
      h.mock.auditLog.findMany({where:{action:'stocktake.approved'}}),
      h.mock.auditLog.findMany({where:{action:'inventory.balance.changed',entityId:{in:['a']}}}),
    ]);
    h.mock.auditLog.findMany.mockResolvedValueOnce(firstResults[0]).mockResolvedValueOnce(firstResults[1]).mockResolvedValueOnce([{id:'audit',entityId:'reserve',before:{onHand:999},after:{},metadata:{}}]);
    expect(await proof(h)).toBeNull();
  });
});
