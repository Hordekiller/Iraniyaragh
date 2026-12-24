import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/database/prisma.service';
import { assertIsolatedTestDatabase } from '../src/test/database-url.guard';
import { AuditLogService } from '../src/modules/audit/audit-log.service';
import { ShippingCostDocumentReviewService } from '../src/modules/orders/shipping-cost-document-review.service';
import { ShippingFinancialObservationService } from '../src/modules/orders/shipping-financial-observation.service';
import { ShippingFinancialObservationReportService } from '../src/modules/orders/shipping-financial-observation-report.service';

const db = new PrismaService(), audit = new AuditLogService(db);
const policy = { enabled: true, approvedRevision: 'synthetic-test-only', gatewayEnvironment: 'sandbox', amountCapRial: 10000n,
  maxGrossWeightGrams: 5000, maxOuterDimensionMm: 5000 } as const;
const observations = new ShippingFinancialObservationService(db,audit,policy);
const docs = new ShippingCostDocumentReviewService(db,audit);
const reporting = new ShippingFinancialObservationReportService(db,policy);
const digest = (s:string)=>createHash('sha256').update(s).digest('hex');
const cohort = {from:'2026-01-01',toExclusive:'2026-01-02'};
const quotedAt = new Date('2026-01-01T00:00:00Z'), measuredAt = new Date('2026-01-01T10:00:00Z'), costAt = new Date('2026-01-01T11:00:00Z');

describe.sequential('Disposable PostgreSQL committed documentary financial observations',()=>{
  let connected=false;
  beforeAll(async()=>{
    const guard=assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    if(process.env.SHIPPING_FINANCIAL_OBSERVATION_COMMITTED_TEST!=='1' || guard.databaseName!=='shipping_financial_local_test' ||
      new URL(guard.databaseUrl).hostname!=='127.0.0.1') throw Error('Require explicit dedicated empty loopback shipping_financial_local_test.');
    await db.$connect();connected=true;
    if(await db.user.count()!==0 || await db.order.count()!==0 || await db.shippingReconciliationRevision.count()!==0)throw Error('Dedicated fixture database must be empty.');
  });
  afterAll(async()=>{if(connected)await db.$disconnect();});

  async function fixture(legacyQuote=false){
    const suffix=randomUUID().replaceAll('-','');
    const base={status:'ACTIVE' as const,isEmailVerified:true,emailVerifiedAt:new Date(),createdAt:new Date(Date.now()-60000)};
    const [physical,reviewer,finance]=await Promise.all(['physical','reviewer','finance'].map(label=>db.user.create({data:{...base,email:`${label}-${suffix}@example.test`}})));
    const mobile=`+989${(BigInt('0x'+suffix)%1000000000n).toString().padStart(9,'0')}`;
    const customer=await db.customer.create({data:{userId:physical.id,mobile}});
    const cart=await db.cart.create({data:{customerId:customer.id}});
    const method=await db.shippingMethod.create({data:{code:'obs-'+suffix,title:'Fixture shipping',amount:100n,policyRevision:'fixture-'+suffix,isActive:false}});
    const order=await db.order.create({data:{number:'OBS-'+suffix,customerId:customer.id,status:'PAID',subtotal:1000n,shipping:100n,discount:0n,grandTotal:1100n,
      addressSnapshot:{fixture:true},shippingMethod:method.code,shippingMethodTitle:method.title,shippingPolicyRevision:method.policyRevision,pricePolicyRevision:'catalog-sale-price-v1',
      reservationExpiresAt:new Date('2026-01-01T00:15:00Z'),createdAt:quotedAt}});
    const fulfillment=await db.fulfillment.create({data:{orderId:order.id,status:'READY_TO_SHIP'}});
    const quote=await db.shippingQuote.create({data:{customerId:customer.id,cartId:cart.id,cartVersion:cart.version,shippingMethodId:method.id,methodCode:method.code,methodTitle:method.title,
      addressHash:digest(suffix),subtotal:1000n,amount:100n,pricePolicyRevision:order.pricePolicyRevision,policyRevision:method.policyRevision,promotionDiscount:0n,
      shippingDiscount:legacyQuote?null:0n,expiresAt:new Date('2026-01-01T00:15:00Z'),createdAt:quotedAt,consumedAt:new Date('2026-01-01T00:01:00Z'),orderId:order.id}});
    const payment=await db.payment.create({data:{orderId:order.id,provider:'zarinpal',amount:1100n,status:'PAID',authority:'fixture-'+suffix,
      referenceId:'fixture-'+suffix,idempotencyKey:digest(suffix+'key'),idempotencyFingerprint:digest(suffix+'fingerprint'),gatewayEnvironment:'sandbox'}});
    await db.paymentTransition.create({data:{paymentId:payment.id,from:'PENDING',to:'PAID',reason:'GATEWAY_VERIFIED',requestId:'payment-'+suffix}});
    await db.orderTransition.create({data:{orderId:order.id,from:'PENDING_PAYMENT',to:'PAID',reason:'PAYMENT_VERIFIED',requestId:'order-'+suffix}});
    async function measure(revision:number,carrierCostRial:bigint){
      return db.shippingCostEvidenceRevision.create({data:{orderId:order.id,fulfillmentId:fulfillment.id,shipmentId:null,revision,packageCount:1,goodsWeightGrams:100,
        packagingWeightGrams:10,grossWeightGrams:110,outerLengthMm:100,outerWidthMm:80,outerHeightMm:50,measuredAt,weighingReference:'fixture-scale',
        carrier:'Post',carrierCostRial,carrierCostReference:'PRIVATE-CARRIER-REF',carrierCostRecordedAt:costAt,
        packagingCostRial:10n,packagingCostReference:'PRIVATE-PACKAGING-REF',packagingCostRecordedAt:costAt,
        reason:'synthetic physical evidence',actorId:physical.id,requestId:'physical-'+suffix}});
    }
    async function review(revision:number){
      const result=await docs.record(order.id,String(revision),{expectedReviewRevision:null,decision:'STAFF_DOCUMENTS_ATTESTED',
        carrierReceiptIdentifier:`RECEIPT-${suffix.toUpperCase()}-${revision}`,reviewReference:'fixture-review',documentsInspected:true,nonOverlappingCostsConfirmed:true,documentedZeroConfirmed:false,reason:'synthetic review'},
        {actorId:reviewer.id,requestId:`review-${suffix}-${revision}`,idempotencyKey:`review-${suffix}-${revision}`});
      return result.data.review;
    }
    function command(expectedEvidenceRevision:number,expectedReviewId:string,expectedObservationRevision:number|null){
      return {expectedOrderVersion:order.version,expectedEvidenceRevision,expectedReviewId,expectedObservationRevision,reason:'synthetic documentation only'};
    }
    function context(key:string){return {actorId:finance.id,requestId:'finance-'+key,idempotencyKey:key};}
    return {order,fulfillment,quote,payment,physical,reviewer,finance,measure,review,command,context};
  }

  it('records immutable current evidence once; replays concurrent duplicates; aggregates one latest historical observation per order',async()=>{
    const f=await fixture();
    await f.measure(1,80n);
    const rev=await f.review(1);
    const command=f.command(1,rev.id,null);
    const context=f.context('first');
    const result=await Promise.all([observations.record(f.order.id,command,context),observations.record(f.order.id,command,context)]);
    expect(result[0]).toEqual(result[1]);
    expect(result[0].data.observation).toMatchObject({revision:1,estimatedShippingRial:'100',actualShippingCostRial:'90',
      grossVarianceRial:'-10',customerCollectedOverActualCostRial:'10',providerVerified:false,financialAdjustmentAuthorized:false});
    expect(await db.shippingReconciliationRevision.count({where:{orderId:f.order.id}})).toBe(1);
    expect(await db.auditLog.count({where:{action:'shipping.financial-observation.recorded',actorId:f.finance.id}})).toBe(1);
    await expect(observations.record(f.order.id,{...command,reason:'changed'},context)).rejects.toMatchObject({status:409});
    await expect(observations.record(f.order.id,f.command(1,rev.id,1),f.context('duplicate-review'))).rejects.toMatchObject({status:409});
    expect(JSON.stringify(result)).not.toContain('PRIVATE-CARRIER-REF');
    expect((await reporting.report(cohort)).data.counts).toMatchObject({cohortOrderCount:'1',latestObservedOrders:'1',currentDocumentObservedOrders:'1',observedActualShippingCostRial:'90'});
    await f.measure(2,120n);
    const next=await f.review(2);
    expect((await reporting.report(cohort)).data.counts).toMatchObject({latestObservedOrders:'1',currentDocumentObservedOrders:'0',historicalOrSupersededObservedOrders:'1',observedActualShippingCostRial:'90'});
    const second=await observations.record(f.order.id,f.command(2,next.id,1),f.context('second'));
    expect(second.data.observation).toMatchObject({revision:2,actualShippingCostRial:'130',merchantFundingBeforeSettlementRial:'30'});
    expect((await reporting.report(cohort)).data.counts).toMatchObject({latestObservedOrders:'1',currentDocumentObservedOrders:'1',observedActualShippingCostRial:'130',observedGrossVarianceRial:'30',observedMerchantFundingBeforeSettlementRial:'30'});
    expect((await observations.history(f.order.id,{limit:'1'})).data).toMatchObject({nextBeforeRevision:2,items:[{revision:2}]});
    expect((await observations.history(f.order.id,{beforeRevision:'2'})).data).toMatchObject({nextBeforeRevision:null,items:[{revision:1}]});
    expect(await db.order.findUniqueOrThrow({where:{id:f.order.id}})).toEqual(f.order);
    expect(await db.fulfillment.findUniqueOrThrow({where:{id:f.fulfillment.id}})).toEqual(f.fulfillment);
    expect(await db.payment.findUniqueOrThrow({where:{id:f.payment.id}})).toEqual(f.payment);
    expect(await db.refund.count()).toBe(0);expect(await db.invoiceDocument.count()).toBe(0);
  });
  it('rejects missing immutable split without inventing amounts; report distinguishes measured and unmeasured orders',async()=>{
    const f=await fixture(true);
    const unmeasured=await fixture();
    await f.measure(1,80n);
    const rev=await f.review(1);
    await expect(observations.record(f.order.id,f.command(1,rev.id,null),f.context('legacy'))).rejects.toMatchObject({status:409});
    expect(await db.shippingReconciliationRevision.count({where:{orderId:{in:[f.order.id,unmeasured.order.id]}}})).toBe(0);
    expect((await reporting.report(cohort)).data.counts).toMatchObject({cohortOrderCount:'3',unmeasuredOrders:'1',attestedOrders:'2',latestObservedOrders:'1',observedActualShippingCostRial:'130'});
    expect((await reporting.report({from:'2026-01-02',toExclusive:'2026-01-03'})).data.counts).toMatchObject({cohortOrderCount:'0',latestObservedOrders:'0',observedActualShippingCostRial:'0'});
  });
});
