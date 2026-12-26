import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { PurchasingService } from '../purchasing/purchasing.service';
import { InventoryService } from './inventory.service';
import { StocktakeService } from '../stocktake/stocktake.service';
import { EMPTY_AXIS_SIGNATURE, canonicalizeSku } from '../catalog/variant-identifiers';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';

describe.sequential('Evidence-backed historical opening on PostgreSQL',()=>{
  const uid=randomUUID().replaceAll('-','');
  const actorId='actor-'+uid,supplierId='supplier-'+uid,productId='product-'+uid,variantId='variant-'+uid,customerId='customer-'+uid;
  const db=new PrismaService(), audit=new AuditLogService(db);
  const policy=new InventoryCostPolicyService(db,audit), purchasing=new PurchasingService(db,audit);
  const inventory=new InventoryService(db,audit), stocktake=new StocktakeService(db,audit);
  const principal:AuthPrincipalContext={userId:actorId,sessionId:'fixture',tokenId:'fixture',authenticationLevel:'STAFF_MFA',
    authenticatedAt:new Date(),accessExpiresAt:new Date(Date.now()+60_000),
    permissions:new Set(['settings.manage','reports.read','inventory.read','pricing.read'])};
  const warehouses:string[]=[];
  let connected=false, sequence=0;
  let fifoStocktakeItemId='';
  const context=(key:string)=>({actorId,requestId:'opening-'+uid,idempotencyKey:key+'-'+uid+'-'+sequence++});
  const pause=()=>new Promise(resolve=>setTimeout(resolve,10));
  async function clear() {
    assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    await db.$executeRawUnsafe('TRUNCATE "InventoryCostPosting","InventoryCostPolicyCommand","InventoryCostPolicyRevision"');
  }
  beforeAll(async()=>{
    assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    await db.$connect(); connected=true; await clear();
    await db.user.create({data:{id:actorId,email:actorId+'@example.test',status:'ACTIVE'}});
    await db.supplier.create({data:{id:supplierId,code:supplierId,name:'Opening fixture supplier'}});
    await db.product.create({data:{id:productId,slug:productId,name:'Opening fixture product',status:'ACTIVE'}});
    await db.productVariant.create({data:{id:variantId,productId,sku:variantId,skuKey:canonicalizeSku(variantId),
      combinationSignature:EMPTY_AXIS_SIGNATURE,status:'ACTIVE',isActive:true,costPrice:999n,salePrice:1000n}});
    await db.customer.create({data:{id:customerId,mobile:'+989'+uid.replace(/\D/g,'').padStart(9,'0').slice(0,9)}});
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
  });
  afterAll(async()=>{
    vi.unstubAllEnvs(); if (!connected) return;
    await clear();
    await db.stocktakeCommandRecord.deleteMany({where:{actorId}});
    await db.stocktakeItem.deleteMany({where:{stocktake:{warehouseId:{in:warehouses}}}});
    await db.stocktake.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.auditLog.deleteMany({where:{actorId}});
    await db.stockReservation.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.order.deleteMany({where:{customerId}});
    await db.customer.deleteMany({where:{id:customerId}});
    await db.purchaseOrderCommandRecord.deleteMany({where:{actorId}});
    await db.purchaseReceiptLine.deleteMany({where:{receipt:{warehouseId:{in:warehouses}}}});
    await db.purchaseReceipt.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.inventoryMovement.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.inventoryBalance.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.purchaseOrder.deleteMany({where:{supplierId}});
    await db.warehouseLocation.deleteMany({where:{warehouseId:{in:warehouses}}});
    await db.warehouse.deleteMany({where:{id:{in:warehouses}}});
    await db.productVariant.deleteMany({where:{id:variantId}});
    await db.product.deleteMany({where:{id:productId}});
    await db.supplier.deleteMany({where:{id:supplierId}});
    await db.user.deleteMany({where:{id:actorId}});
    await db.$disconnect();
  });
  const choose=async(method:'FIFO'|'MOVING_WEIGHTED_AVERAGE')=>{
    const current=(await policy.read()).policy;
    return policy.revise(actorId,'opening-'+uid,{method,expectedVersion:current?.version??null,reason:'Approved fixture policy'},'method-'+method+'-'+uid);
  };
  async function fixture(key:string,onHand=0) {
    const warehouseId='wh-'+key+'-'+uid,locationId='loc-'+key+'-'+uid;
    warehouses.push(warehouseId);
    await db.warehouse.create({data:{id:warehouseId,code:warehouseId,name:'Opening fixture warehouse'}});
    await db.warehouseLocation.create({data:{id:locationId,warehouseId,code:'OPENING',name:'Fixture location'}});
    const scope={warehouseId,locationId,variantId};
    await db.inventoryBalance.create({data:{...scope,onHand,available:onHand}});
    return scope;
  }
  type Scope=Awaited<ReturnType<typeof fixture>>;
  async function buy(scope:Scope,qty:number,cost:string) {
    await pause();
    const draft=await purchasing.create({supplierId,warehouseId:scope.warehouseId,items:[{variantId,orderedQty:qty,unitCost:cost}]},context('buy'));
    await purchasing.approve(draft.id,{expectedVersion:0},context('approve'));
    await purchasing.receive(draft.id,{expectedVersion:1,externalReference:'invoice-'+uid+'-'+sequence,lines:[{variantId,locationId:scope.locationId,quantity:qty}]},context('receipt'));
  }
  async function sell(scope:Scope,qty:number) {
    await pause();
    const order=await db.order.create({data:{number:'sale-'+uid+'-'+sequence++,customerId,status:'PAID',subtotal:1000n,grandTotal:1000n,
      addressSnapshot:{fixture:true},shippingMethod:'STANDARD',shippingMethodTitle:'Fixture',shippingPolicyRevision:'fixture',
      pricePolicyRevision:'fixture',reservationExpiresAt:new Date(Date.now()+60_000)}});
    await inventory.reserve({...scope,orderId:order.id,quantity:qty,expiresAt:new Date(Date.now()+60_000),...context('reserve')});
    await db.$transaction(tx=>inventory.consumeReservationsForOrder(tx,order.id,{actorId,requestId:'opening-'+uid}));
  }
  async function count(scope:Scope,qty:number) {
    await pause();
    const ctx=(key:string)=>({...context(key),canApprove:true});
    const draft=await stocktake.create({warehouseId:scope.warehouseId,scopeType:'VARIANTS',variantIds:[scope.variantId]},ctx('count-draft'));
    const started=await stocktake.start(draft.id,{expectedVersion:draft.version},ctx('count-start'));
    const counted=await stocktake.count(started.id,{expectedVersion:started.version,lines:[{locationId:scope.locationId,variantId:scope.variantId,countedQty:qty}]},ctx('count-line'));
    const review=await stocktake.submit(counted.id,{expectedVersion:counted.version},ctx('count-submit'));
    const complete=await stocktake.approve(review.id,{expectedVersion:review.version},ctx('count-approve'));
    return db.stocktakeItem.findUniqueOrThrow({where:{stocktakeId_locationId_variantId:{stocktakeId:complete.id,locationId:scope.locationId,variantId:scope.variantId}}});
  }
  const input=(scope:Scope,itemId:string)=>({...scope,openingStocktakeItemId:itemId,historyVerified:true as const});
  const review=(scope:Scope,itemId:string)=>policy.posting(principal,input(scope,itemId),'opening-'+uid);
  function approval(result:Awaited<ReturnType<typeof review>>) {
    if (!('approval' in result)||!result.approval) throw Error('Expected review fingerprint');
    return result.approval;
  }
  async function laterPost(scope:Scope) {
    const p=await policy.posting(principal,scope,'opening-'+uid);
    return policy.posting(principal,{...scope,approval:approval(p)},'opening-'+uid);
  }
  it('uses complete FIFO source and approved count to carry forward cost; rejects stale approval and concurrent replay posts once',async()=>{
    await choose('FIFO');
    const scope=await fixture('fifo');
    await buy(scope,2,'5'); await buy(scope,3,'10'); await sell(scope,3);
    const oldCount=await count(scope,2);
    expect(await policy.posting(principal,scope,'opening-'+uid)).toMatchObject({state:'BLOCKED',reason:'OPENING_EVIDENCE_REQUIRED'});
    expect(await review(scope,'missing-count')).toMatchObject({state:'BLOCKED',reason:'OPENING_SOURCE_EVIDENCE_REQUIRED'});
    await expect(policy.posting(principal,{...scope,openingStocktakeItemId:oldCount.id},'opening-'+uid)).rejects.toThrow();
    const stale=await review(scope,oldCount.id);
    expect(stale).toMatchObject({state:'READY',evidencedOpening:true,remainingIrr:'20',acquiredIrr:'20',cogsIrr:'0'});
    await buy(scope,1,'7');
    await expect(policy.posting(principal,{...input(scope,oldCount.id),approval:approval(stale)},'opening-'+uid)).rejects.toThrow();
    expect(await review(scope,oldCount.id)).toMatchObject({state:'BLOCKED',reason:'OPENING_SOURCE_EVIDENCE_REQUIRED'});
    const fresh=await count(scope,3); fifoStocktakeItemId=fresh.id;
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','false');
    expect(await review(scope,fresh.id)).toMatchObject({state:'DISABLED',approval:null,remainingIrr:'27',cogsIrr:'0'});
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
    const p=await review(scope,fresh.id);
    const balance=await db.inventoryBalance.findUniqueOrThrow({where:{warehouseId_locationId_variantId:scope}});
    const movementsBefore=await db.inventoryMovement.count({where:scope});
    const postedInput={...input(scope,fresh.id),approval:approval(p)};
    const results=await Promise.all([1,2].map(()=>policy.posting(principal,postedInput,'opening-'+uid)));
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({state:'POSTED',posted:{opening:true,evidencedOpening:true,sequence:1,remainingIrr:'27',acquiredIrr:'27',cogsIrr:'0'}});
    const entry=await db.inventoryCostPosting.findFirstOrThrow({where:{balanceId:balance.id}});
    expect(entry).toMatchObject({openingStocktakeItemId:fresh.id,quantity:3,remainingIrr:27n,acquiredIrr:27n,consumedIrr:0n,entries:[]});
    expect(await db.inventoryMovement.count({where:scope})).toBe(movementsBefore);
    await sell(scope,1);
    expect(await laterPost(scope)).toMatchObject({posted:{opening:false,sequence:2,remainingIrr:'17',cogsIrr:'10',acquiredIrr:'0'}});
    expect((await db.inventoryCostPosting.findUniqueOrThrow({where:{id:entry.id}})).remainingIrr).toBe(27n);
    await expect(db.stocktakeItem.update({where:{id:fresh.id},data:{countedQty:99}})).rejects.toThrow();
    await expect(db.stocktake.update({where:{id:fresh.stocktakeId},data:{notes:'unexpected mutation'}})).rejects.toThrow();
    // Privileged fixture deletion of historical audit proof must fail closed even with no new movement.
    const historicalReceipt=await db.inventoryMovement.findFirstOrThrow({where:{...scope,type:'RECEIPT'},orderBy:{createdAt:'asc'}});
    await db.auditLog.deleteMany({where:{entityId:historicalReceipt.id,entityType:'inventory-movement',action:'inventory.balance.changed'}});
    expect(await policy.posting(principal,scope,'opening-'+uid)).toMatchObject({state:'BLOCKED',reason:'OPENING_SOURCE_CHANGED'});
    expect((await db.inventoryCostPosting.findUniqueOrThrow({where:{id:entry.id}})).remainingIrr).toBe(27n);
  });
  it('uses moving weighted opening without historical COGS, rejects cross-scope stocktake evidence and retains rounding remainder',async()=>{
    await choose('MOVING_WEIGHTED_AVERAGE');
    const scope=await fixture('wac');
    await buy(scope,2,'5'); await buy(scope,3,'11'); await sell(scope,3);
    expect(await review(scope,fifoStocktakeItemId)).toMatchObject({state:'BLOCKED',reason:'OPENING_SOURCE_EVIDENCE_REQUIRED'});
    const item=await count(scope,2);
    const p=await review(scope,item.id);
    const posted=await policy.posting(principal,{...input(scope,item.id),approval:approval(p)},'opening-'+uid);
    expect(posted).toMatchObject({posted:{opening:true,evidencedOpening:true,method:'MOVING_WEIGHTED_AVERAGE',remainingIrr:'18',acquiredIrr:'18',cogsIrr:'0'}});
    await buy(scope,1,'10');await sell(scope,2);
    expect(await laterPost(scope)).toMatchObject({posted:{remainingIrr:'10',acquiredIrr:'10',cogsIrr:'18'}});
    await sell(scope,1);
    expect(await laterPost(scope)).toMatchObject({posted:{remainingIrr:'0',cogsIrr:'10'}});
  });
  it('a completed clean count alone does not establish a cost basis for manually entered existing stock',async()=>{
    const scope=await fixture('unknown',7);
    const item=await count(scope,7);
    expect(await review(scope,item.id)).toMatchObject({state:'BLOCKED',reason:'OPENING_SOURCE_EVIDENCE_REQUIRED'});
    expect(await db.inventoryCostPosting.count({where:{openingStocktakeItemId:item.id}})).toBe(0);
  });
});
