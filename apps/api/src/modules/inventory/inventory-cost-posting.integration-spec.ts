import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { PurchasingService } from '../purchasing/purchasing.service';
import { InventoryService } from './inventory.service';
import { EMPTY_AXIS_SIGNATURE, canonicalizeSku } from '../catalog/variant-identifiers';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';

describe.sequential('Scoped cost posting on isolated PostgreSQL', () => {
  const id = randomUUID().replaceAll('-','');
  const scope = { warehouseId: 'wh-'+id, locationId: 'loc-'+id, variantId: 'variant-'+id };
  const actorId = 'actor-'+id, supplierId = 'supplier-'+id, productId = 'product-'+id, customerId = 'customer-'+id;
  const db = new PrismaService(), audit = new AuditLogService(db);
  const policy = new InventoryCostPolicyService(db,audit), purchasing = new PurchasingService(db,audit), inventory = new InventoryService(db,audit);
  const principal: AuthPrincipalContext = { userId: actorId, sessionId: 'fixture', tokenId: 'fixture', authenticationLevel:'STAFF_MFA',
    authenticatedAt: new Date(), accessExpiresAt:new Date(Date.now()+60_000),
    permissions:new Set(['settings.manage','reports.read','inventory.read','pricing.read']) };
  const context = (key:string) => ({ actorId, requestId: 'cost-'+id, idempotencyKey: key+'-'+id });
  let connected = false;
  const pause = () => new Promise(resolve => setTimeout(resolve,10));
  async function clear() {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment:process.env.NODE_ENV });
    await db.$executeRawUnsafe('TRUNCATE "InventoryCostPosting", "InventoryCostPolicyCommand", "InventoryCostPolicyRevision"');
  }
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment:process.env.NODE_ENV });
    await db.$connect(); connected = true; await clear();
    await db.user.create({ data:{ id:actorId, email:actorId+'@example.test', status:'ACTIVE' } });
    await db.supplier.create({ data:{ id:supplierId, code:supplierId, name:'Fixture supplier' } });
    await db.warehouse.create({ data:{ id:scope.warehouseId, code:scope.warehouseId, name:'Fixture warehouse' } });
    await db.warehouseLocation.create({ data:{ id:scope.locationId, warehouseId:scope.warehouseId, code:'COST', name:'Fixture location' } });
    await db.product.create({ data:{ id:productId, slug:productId, name:'Fixture product', status:'ACTIVE' } });
    await db.productVariant.create({ data:{ id:scope.variantId, productId, sku:scope.variantId, skuKey:canonicalizeSku(scope.variantId),
      combinationSignature:EMPTY_AXIS_SIGNATURE, status:'ACTIVE', isActive:true, costPrice:999n, salePrice:1000n } });
    await db.inventoryBalance.create({ data: scope });
    await db.customer.create({ data:{ id:customerId, mobile:'+989'+id.replace(/\D/g,'').padStart(9,'0').slice(0,9) } });
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','false');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!connected) return;
    await clear();
    await db.auditLog.deleteMany({ where:{ actorId } });
    await db.stockReservation.deleteMany({ where:scope });
    await db.order.deleteMany({ where:{ customerId } });
    await db.customer.deleteMany({ where:{ id:customerId } });
    await db.purchaseOrderCommandRecord.deleteMany({ where:{ actorId } });
    await db.purchaseReceiptLine.deleteMany({ where:{ receipt:{ warehouseId:scope.warehouseId } } });
    await db.purchaseReceipt.deleteMany({ where:{ warehouseId:scope.warehouseId } });
    await db.inventoryMovement.deleteMany({ where:scope });
    await db.inventoryBalance.deleteMany({ where:scope });
    await db.purchaseOrder.deleteMany({ where:{ supplierId } });
    await db.productVariant.deleteMany({ where:{ id:scope.variantId } });
    await db.product.deleteMany({ where:{ id:productId } });
    await db.warehouseLocation.deleteMany({ where:{ id:scope.locationId } });
    await db.warehouse.deleteMany({ where:{ id:scope.warehouseId } });
    await db.supplier.deleteMany({ where:{ id:supplierId } });
    await db.user.deleteMany({ where:{ id:actorId } });
    await db.$disconnect();
  });
  const preview=()=>policy.posting(principal,scope,'cost-'+id);
  async function commit() {
    const p = await preview(); expect(p.state).toBe('READY');
    if (!('approval' in p) || !p.approval) throw Error('Expected review fingerprint');
    return policy.posting(principal,{...scope,approval:p.approval},'cost-'+id);
  }
  async function buy(qty:number,cost:string,key:string) {
    await pause();
    const draft=await purchasing.create({ supplierId,warehouseId:scope.warehouseId,items:[{variantId:scope.variantId,orderedQty:qty,unitCost:cost}] },context(key+'-create'));
    await purchasing.approve(draft.id,{expectedVersion:0},context(key+'-approve'));
    await purchasing.receive(draft.id,{expectedVersion:1,externalReference:key+'-'+id,lines:[{variantId:scope.variantId,locationId:scope.locationId,quantity:qty}]},context(key+'-receipt'));
  }
  async function sell(qty:number,key:string) {
    await pause();
    const order=await db.order.create({data:{ number:key+'-'+id,customerId,status:'PAID',subtotal:1000n,grandTotal:1000n,addressSnapshot:{fixture:true},
      shippingMethod:'STANDARD',shippingMethodTitle:'Fixture',shippingPolicyRevision:'fixture',pricePolicyRevision:'fixture',reservationExpiresAt:new Date(Date.now()+60_000) }});
    await inventory.reserve({...scope,orderId:order.id,quantity:qty,expiresAt:new Date(Date.now()+60_000),...context('reserve-'+key)});
    await db.$transaction(tx=>inventory.consumeReservationsForOrder(tx,order.id,{actorId,requestId:'cost-'+id}));
  }
  it('keeps gate off, rejects missing permission and commits one concurrent zero opening', async () => {
    await policy.revise(actorId,'cost-'+id,{method:'FIFO',expectedVersion:null,reason:'Approved fixture policy'},'fifo-'+id);
    expect(await preview()).toMatchObject({state:'DISABLED',approval:null,remainingIrr:'0'});
    await expect(policy.posting(principal,{...scope,approval:'a'.repeat(64)},'cost-'+id)).rejects.toThrow();
    await expect(policy.posting({...principal,permissions:new Set(['settings.manage'])},scope,'cost-'+id)).rejects.toThrow();
    await expect(policy.posting(principal,{...scope,variantId:scope.variantId+'\n'},'cost-'+id)).rejects.toThrow();
    vi.stubEnv('INVENTORY_COST_POSTING_ENABLED','true');
    const p=await preview();
    if (!('approval' in p)||!p.approval) throw Error('Missing opening approval');
    const approval=p.approval;
    const results=await Promise.all([1,2].map(()=>policy.posting(principal,{...scope,approval},'cost-'+id)));
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({state:'POSTED',posted:{sequence:1,quantity:0,remainingIrr:'0'}});
    expect(await db.inventoryCostPosting.count()).toBe(1);
  });
  it('posts FIFO acquisitions and exact COGS, never revalues after new method selection', async () => {
    await buy(2,'5','first'); await buy(3,'10','second');
    await sell(3,'fifo-issue');
    expect(await commit()).toMatchObject({state:'POSTED',posted:{sequence:2,method:'FIFO',quantity:2,remainingIrr:'20',acquiredIrr:'40',cogsIrr:'20'}});
    const report=await policy.coverage(principal,{warehouseId:scope.warehouseId,variantId:scope.variantId},'cost-coverage-'+id);
    expect(report).toMatchObject({valuationEnabled:false,postedPageSubtotalIrr:'20',previewPageSubtotalIrr:null,
      evidenceRequiredPageCount:0,items:[{status:'POSTED_CURRENT',onHand:2,knownQuantity:2,unvaluedQuantity:0,remainingIrr:'20',method:'FIFO'}]});
    expect(await db.inventoryCostPosting.count()).toBe(2);
    await expect(policy.coverage({...principal,permissions:new Set(['settings.manage'])},{warehouseId:scope.warehouseId},'cost-coverage-'+id)).rejects.toThrow();

    await policy.revise(actorId,'cost-'+id,{method:'MOVING_WEIGHTED_AVERAGE',expectedVersion:1,reason:'Approved next fixture policy'},'average-'+id);
    expect(await preview()).toMatchObject({state:'BLOCKED',reason:'OPENING_EVIDENCE_REQUIRED'});
    await sell(2,'fifo-final');
    expect(await commit()).toMatchObject({posted:{sequence:3,method:'FIFO',quantity:0,cogsIrr:'20',remainingIrr:'0'}});
    expect(await commit()).toMatchObject({posted:{sequence:4,method:'MOVING_WEIGHTED_AVERAGE',quantity:0,remainingIrr:'0'}});
    await buy(2,'5','third');await buy(3,'11','fourth'); await sell(3,'average-issue');
    expect(await commit()).toMatchObject({posted:{sequence:5,method:'MOVING_WEIGHTED_AVERAGE',quantity:2,remainingIrr:'18',acquiredIrr:'43',cogsIrr:'25'}});
    await sell(2,'average-final');
    expect(await commit()).toMatchObject({posted:{sequence:6,quantity:0,remainingIrr:'0',cogsIrr:'18'}});
    expect(await db.inventoryCostPosting.count()).toBe(6);
    const first=await db.inventoryCostPosting.findFirstOrThrow({where:{sequence:2}});
    expect(first.remainingIrr).toBe(20n);
    await expect(db.inventoryCostPosting.update({where:{id:first.id},data:{remainingIrr:0n}})).rejects.toThrow();
    expect((await db.inventoryCostPosting.findUniqueOrThrow({where:{id:first.id}})).remainingIrr).toBe(20n);
    const history=await policy.history(principal,scope);
    expect(history.latestSequence).toBe(6);
    expect(history.items.map(row=>row.sequence)).toEqual([6,5,4,3,2,1]);
    expect(history.items.find(row=>row.sequence===2)).toMatchObject({remainingIrr:'20',acquiredIrr:'40',cogsIrr:'20'});
    expect((await policy.history(principal,{...scope,beforeSequence:'3'})).items.map(row=>row.sequence)).toEqual([2,1]);
    expect((await policy.history(principal,{...scope,locationId:'wrong'})).balance).toBeNull();
    await expect(policy.history({...principal,permissions:new Set(['settings.manage'])},scope)).rejects.toThrow();
  });
  it('fails closed on unsupported movement and does not create financial entries', async () => {
    await pause();
    await db.$transaction(async tx=>{
      await tx.inventoryMovement.create({data:{...scope,type:'ADJUSTMENT_IN',quantity:1,beforeOnHand:0,afterOnHand:1}});
      await tx.inventoryBalance.update({where:{warehouseId_locationId_variantId:scope},data:{onHand:1,available:1,version:{increment:1}}});
    });
    expect(await preview()).toMatchObject({state:'BLOCKED',reason:'MOVEMENT_ATTRIBUTION_POLICY_REQUIRED'});
    expect(await db.inventoryCostPosting.count()).toBe(6);
  });
});
