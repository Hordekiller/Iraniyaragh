import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {PrismaService} from '../src/database/prisma.service';
import {assertIsolatedTestDatabase} from '../src/test/database-url.guard';
import {AuditLogService} from '../src/modules/audit/audit-log.service';
import {ShippingCostDocumentReviewService} from '../src/modules/orders/shipping-cost-document-review.service';
const prisma=new PrismaService();
describe('isolated committed documentary review concurrency',()=>{
  beforeAll(async()=>{
    const guarded=assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    if(process.env.SHIPPING_DOCUMENT_REVIEW_COMMITTED_TEST!=='1'||guarded.databaseName!=='shipping_document_review_concurrency_test'||new URL(guarded.databaseUrl).hostname!=='127.0.0.1')throw Error('Use fresh dedicated loopback shipping_document_review_concurrency_test and explicit opt-in.');
    await prisma.$connect();
    if(await prisma.user.count()!==0||await prisma.order.count()!==0||await prisma.shippingCostEvidenceReview.count()!==0||await prisma.shippingCarrierReceiptClaim.count()!==0)throw Error('Disposable probe DB must be empty.');
  });
  afterAll(async()=>prisma.$disconnect());
  async function actor(label:string){
    const id=randomUUID().replaceAll('-','');
    return prisma.user.create({data:{email:`${label}-${id}@example.test`,status:'ACTIVE',isEmailVerified:true,emailVerifiedAt:new Date(),createdAt:new Date(Date.now()-60000)}});
  }
  async function fixture(){
    const physical=await actor('physical');
    const suffix=randomUUID().replaceAll('-','');
    const mobile=`+989${(BigInt('0x'+suffix)%1000000000n).toString().padStart(9,'0')}`;
    const customer=await prisma.customer.create({data:{userId:physical.id,mobile}});
    const order=await prisma.order.create({data:{number:'DOC-'+suffix,customerId:customer.id,status:'PAID',subtotal:1000n,discount:0n,shipping:100n,grandTotal:1100n,
      addressSnapshot:{fixture:true},shippingMethod:'post',shippingMethodTitle:'Fixture',shippingPolicyRevision:'fixed-fixture',pricePolicyRevision:'catalog-sale-price-v1',reservationExpiresAt:new Date('2026-01-01T00:15:00Z'),createdAt:new Date('2026-01-01')}});
    const fulfillment=await prisma.fulfillment.create({data:{orderId:order.id,status:'READY_TO_SHIP'}});
    const evidence=await prisma.shippingCostEvidenceRevision.create({data:{orderId:order.id,fulfillmentId:fulfillment.id,revision:1,packageCount:1,
      goodsWeightGrams:100,packagingWeightGrams:10,grossWeightGrams:110,outerLengthMm:100,outerWidthMm:80,outerHeightMm:50,measuredAt:new Date('2026-01-01T10:00:00Z'),
      weighingReference:'scale-fixture',carrier:'Post',carrierCostRial:80n,carrierCostReference:'carrier-fixture',carrierCostRecordedAt:new Date('2026-01-01T11:00:00Z'),
      packagingCostRial:10n,packagingCostReference:'package-fixture',packagingCostRecordedAt:new Date('2026-01-01T11:00:00Z'),reason:'fixture',actorId:physical.id,requestId:'fixture'}});
    return {order,fulfillment,evidence,physical};
  }
  it('exact replay, stale revision, conflicting payload, cross-order receipt claim and read-only review',async()=>{
    const reviewer=await actor('reviewer');
    const a=await fixture(),b=await fixture();
    const service=new ShippingCostDocumentReviewService(prisma,new AuditLogService(prisma));
    const input={expectedReviewRevision:null,decision:'STAFF_DOCUMENTS_ATTESTED',carrierReceiptIdentifier:'RECEIPT-1',reviewReference:'fixture-review',
      documentsInspected:true,nonOverlappingCostsConfirmed:true,documentedZeroConfirmed:false,reason:'fixture'};
    const context=(k:string)=>({actorId:reviewer.id,requestId:'req-'+k,idempotencyKey:k});
    const before=await service.read(a.order.id,'1');
    expect(before.data).toMatchObject({review:null,providerVerified:false,financialAdjustmentAuthorized:false});
    const identical=await Promise.all([service.record(a.order.id,'1',input,context('same')),service.record(a.order.id,'1',input,context('same'))]);
    expect(identical[0]).toEqual(identical[1]);
    expect(await prisma.shippingCostEvidenceReview.count({where:{orderId:a.order.id}})).toBe(1);
    const next={...input,expectedReviewRevision:1};
    const peers=await Promise.allSettled([service.record(a.order.id,'1',next,context('peer1')),service.record(a.order.id,'1',next,context('peer2'))]);
    expect(peers.filter(p=>p.status==='fulfilled')).toHaveLength(1);
    expect(peers.find(p=>p.status==='rejected')).toMatchObject({status:'rejected',reason:{status:409}});
    const payload={...input,expectedReviewRevision:2};
    const conflict=await Promise.allSettled([service.record(a.order.id,'1',{...payload,reason:'a'},context('conflict')),service.record(a.order.id,'1',{...payload,reason:'b'},context('conflict'))]);
    expect(conflict.filter(p=>p.status==='fulfilled')).toHaveLength(1);
    expect(conflict.find(p=>p.status==='rejected')).toMatchObject({status:'rejected',reason:{status:409,response:{code:'IDEMPOTENCY_CONFLICT'}}});
    const fresh={...input,carrierReceiptIdentifier:'RECEIPT-2'};
    const cross=await Promise.allSettled([service.record(a.order.id,'1',{...fresh,expectedReviewRevision:3},context('cross-a')),service.record(b.order.id,'1',fresh,context('cross-b'))]);
    expect(cross.filter(p=>p.status==='fulfilled')).toHaveLength(1);
    expect(cross.find(p=>p.status==='rejected')).toMatchObject({status:'rejected',reason:{status:409}});
    expect(await prisma.shippingCostEvidenceReview.count()).toBe(4);
    expect(await prisma.shippingCarrierReceiptClaim.count()).toBe(2);
    expect(await prisma.auditLog.count({where:{actorId:reviewer.id,action:'shipping.cost.document-review.recorded'}})).toBe(4);
    await expect(service.record(b.order.id,'1',input,context('reuse'))).rejects.toMatchObject({status:409});
    expect(await prisma.order.findUniqueOrThrow({where:{id:a.order.id}})).toEqual(a.order);
    expect(await prisma.fulfillment.findUniqueOrThrow({where:{id:a.fulfillment.id}})).toEqual(a.fulfillment);
    expect(await prisma.shippingReconciliationRevision.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);expect(await prisma.refund.count()).toBe(0);expect(await prisma.invoiceDocument.count()).toBe(0);
    const privateDetail=await service.read(a.order.id,'1');
    expect(privateDetail.data.review).toMatchObject({status:'STAFF_DOCUMENTS_ATTESTED',providerVerified:false,financialAdjustmentAuthorized:false,reviewerId:reviewer.id,reviewReference:'fixture-review'});
    expect(await prisma.shippingCostEvidenceReview.count()).toBe(4);
    expect(await service.readCurrent(a.order.id)).toEqual(privateDetail);
    await expect(service.readCurrent('no-such-order')).rejects.toMatchObject({status:404});
    const {id:oldId,createdAt:oldCreatedAt,...data}=a.evidence;void oldId;void oldCreatedAt;
    const second=await prisma.shippingCostEvidenceRevision.create({data:{...data,revision:2}});
    const latest=await service.readCurrent(a.order.id);
    expect(latest.data).toMatchObject({evidence:{id:second.id,revision:2,isCurrent:true},review:null,providerVerified:false,financialAdjustmentAuthorized:false});
    expect((await service.read(a.order.id,'1')).data.evidence.isCurrent).toBe(false);
    expect(await prisma.shippingCostEvidenceReview.count()).toBe(4);
    expect(await prisma.shippingCarrierReceiptClaim.count()).toBe(2);
    expect(await prisma.auditLog.count({where:{actorId:reviewer.id,action:'shipping.cost.document-review.recorded'}})).toBe(4);

  });
});
