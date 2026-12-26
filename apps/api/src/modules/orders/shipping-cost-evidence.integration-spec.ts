import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { ShippingCostDocumentReviewService } from './shipping-cost-document-review.service';
import { AuditLogService } from '../audit/audit-log.service';

type Evidence = Prisma.ShippingCostEvidenceRevisionUncheckedCreateInput;
type Observation = Prisma.ShippingReconciliationRevisionUncheckedCreateInput;
type Fixture = { tx: Prisma.TransactionClient; orderId: string; paymentId: string; quoteId: string; actorId:string; reviewerId:string;
  review: (patch?: Record<string,unknown>, key?: string) => Promise<{id:string;revision:number}>;
  evidence: (override?: Partial<Evidence>) => Promise<{ id: string; revision: number }>;
  observation: (override?: Partial<Observation>) => Promise<unknown> };
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
// Synthetic DB fixtures only, no payment or carrier API. Roll back immutable
// evidence with its source records; never bypass immutable triggers.
describe.sequential('Single-parcel shipping evidence and paid observation PostgreSQL', () => {
  const prisma = new PrismaService();
  const rollback = new Error('rollback shipping cost evidence fixture');
  let connected = false;
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
  });
  afterAll(async () => { if (connected) await prisma.$disconnect(); });
  const measured = new Date('2026-01-01T10:00:00Z');
  const costAt = new Date('2026-01-01T11:00:00Z');
  const quotedAt = new Date('2026-01-01T00:00:00Z');
  const consumedAt = new Date('2026-01-01T00:01:00Z');
  function withFixture(run: (fixture: Fixture) => Promise<void>, options: { legacyQuote?: boolean; missingTransition?: boolean; fulfillmentStatus?: 'READY_TO_SHIP' | 'PROCESSING' } = {}) {
    const suffix = randomUUID().replaceAll('-', '');
    return prisma.$transaction(async tx => {
      const actorId = `weigh-actor-${suffix}`;
      const user = await tx.user.create({ data: { id: actorId, email: `${suffix}@example.test`, status: 'ACTIVE', isEmailVerified: true, emailVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
      const reviewerId = `weigh-reviewer-${suffix}`;
      await tx.user.create({data:{id:reviewerId,email:`reviewer-${suffix}@example.test`,status:'ACTIVE',isEmailVerified:true,emailVerifiedAt:new Date(),createdAt:new Date(Date.now()-60000)}});
      const mobile = `+989${(BigInt(`0x${suffix}`) % 1_000_000_000n).toString().padStart(9,'0')}`;
      const customer = await tx.customer.create({ data: { userId: user.id, mobile } });
      const cart = await tx.cart.create({ data: { customerId: customer.id } });
      const method = await tx.shippingMethod.create({ data: { code: `weigh-${suffix}`, title: 'Fixed shipping fixture', amount: 100n, policyRevision: `fixed-${suffix}`, isActive: false } });
      const order = await tx.order.create({ data: { number: `WEIGH-${suffix}`, customerId: customer.id, status: 'PAID', subtotal: 1000n, discount: 0n,
        shipping: 100n, grandTotal: 1100n, addressSnapshot: { fixture: true }, shippingMethod: method.code, shippingMethodTitle: method.title,
        shippingPolicyRevision: method.policyRevision, pricePolicyRevision: 'catalog-sale-price-v1', reservationExpiresAt: new Date('2026-01-01T00:15:00Z'), createdAt: quotedAt } });
      const fulfillment = await tx.fulfillment.create({ data: { orderId: order.id, status: options.fulfillmentStatus ?? 'READY_TO_SHIP' } });
      const quote = await tx.shippingQuote.create({ data: { customerId: customer.id, cartId: cart.id, cartVersion: cart.version, shippingMethodId: method.id,
        methodCode: method.code, methodTitle: method.title, addressHash: digest(suffix), subtotal: 1000n, amount: 100n, pricePolicyRevision: order.pricePolicyRevision,
        policyRevision: order.shippingPolicyRevision, promotionDiscount: 0n, shippingDiscount: options.legacyQuote ? null : 0n, expiresAt: new Date('2026-01-01T00:15:00Z'),
        createdAt: quotedAt, consumedAt, orderId: order.id } });
      const payment = await tx.payment.create({ data: { orderId: order.id, provider: 'zarinpal', amount: 1100n, status: 'PAID', referenceId: `fixture-${suffix}`,
        authority: `fixture-${suffix}`, idempotencyKey: digest(`${suffix}-key`), idempotencyFingerprint: digest(`${suffix}-fingerprint`), gatewayEnvironment: 'sandbox' } });
      const payTransitionId = `pay-proof-${suffix}`;
      const orderTransitionId = `order-proof-${suffix}`;
      if (!options.missingTransition) {
        await tx.paymentTransition.create({ data: { id: payTransitionId, paymentId: payment.id, from: 'PENDING', to: 'PAID', reason: 'GATEWAY_VERIFIED', requestId: `pay-${suffix}` } });
        await tx.orderTransition.create({ data: { id: orderTransitionId, orderId: order.id, from: 'PENDING_PAYMENT', to: 'PAID', reason: 'PAYMENT_VERIFIED', requestId: `order-${suffix}` } });
      }
      let currentEvidenceId = '';
      const evidence = async (override: Partial<Evidence> = {}) => {
        const row = await tx.shippingCostEvidenceRevision.create({ data: { orderId: order.id, fulfillmentId: fulfillment.id, shipmentId: null, revision: 1, packageCount: 1,
          goodsWeightGrams: 100, packagingWeightGrams: 10, grossWeightGrams: 110, outerLengthMm: 100, outerWidthMm: 80, outerHeightMm: 50, measuredAt: measured,
          weighingReference: 'fixture-scale', carrier: 'post', carrierCostRial: 80n, carrierCostReference: 'receipt/1', carrierCostRecordedAt: costAt,
          packagingCostRial: 10n, packagingCostReference: 'receipt/2', packagingCostRecordedAt: costAt, reason: 'Fixture evidence', actorId, requestId: 'fixture', ...override } });
        currentEvidenceId = row.id; return row;
      };
      const adapter={ $transaction:async(operation:(client:Prisma.TransactionClient)=>Promise<unknown>)=>{
        await tx.$executeRaw`SET CONSTRAINTS shipping_carrier_receipt_claim_has_review DEFERRED`;
        return operation(tx);
      }} as unknown as PrismaService;
      const service=new ShippingCostDocumentReviewService(adapter,new AuditLogService(prisma));
      let currentReviewId='';
      const review=async(patch:Record<string,unknown>={},key:string=randomUUID())=>{
        const current=await tx.shippingCostEvidenceRevision.findUniqueOrThrow({where:{id:currentEvidenceId}});
        const head=await tx.shippingCostEvidenceReview.findFirst({where:{evidenceRevisionId:current.id},orderBy:{revision:'desc'}});
        const result=await service.record(order.id,String(current.revision),{expectedReviewRevision:head?.revision??null,decision:'STAFF_DOCUMENTS_ATTESTED',carrierReceiptIdentifier:'DOCUMENT-1',reviewReference:'fixture-review',
          documentsInspected:true,nonOverlappingCostsConfirmed:true,documentedZeroConfirmed:current.carrierCostRial===0n||current.packagingCostRial===0n,reason:'fixture review',...patch},
          {actorId:reviewerId,requestId:'review-fixture',idempotencyKey:key});
        currentReviewId=result.data.review.id;return result.data.review;
      };
      const observation = async (override: Partial<Observation> = {}) => {
        if(!Object.hasOwn(override,'costEvidenceReviewId'))await review();
        return tx.shippingReconciliationRevision.create({ data: { orderId: order.id, costEvidenceRevisionId: currentEvidenceId, costEvidenceReviewId: currentReviewId || null,
        revision: 1, status: 'OBSERVED', sourceQuoteId: quote.id, sourceQuoteConsumedAt: consumedAt, sourceShippingMethodCode: method.code, sourceShippingPolicyRevision: method.policyRevision,
        sourcePricePolicyRevision: order.pricePolicyRevision, sourceOrderVersion: order.version, sourceOrderGrandTotalRial: order.grandTotal, paymentId: payment.id,
        sourcePaymentTransitionId: payTransitionId, sourceOrderTransitionId: orderTransitionId, sourceGatewayEnvironment: 'sandbox', invoiceId: null, invoicePayloadHash: null,
        estimatedShippingRial: 100n, shippingDiscountRial: 0n, customerCollectedShippingRial: 100n, actualCarrierCostRial: 80n, actualPackagingCostRial: 10n,
        actualShippingCostRial: 90n, grossVarianceRial: -10n, merchantFundingBeforeSettlementRial: 0n, customerCollectedOverActualCostRial: 10n,
        amountCapRial: 10000n, reason: 'Fixture observation', actorId, requestId: 'fixture', ...override } });
      };
      await run({ tx, orderId: order.id, paymentId: payment.id, quoteId: quote.id, actorId, reviewerId, evidence, review, observation });
      throw rollback;
    });
  }
  it('records history without financial writes, preserves observed quote after pruning', async () => {
    await expect(withFixture(async ({ tx, orderId, paymentId, quoteId, evidence, observation }) => {
      const orderBefore = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      const paymentBefore = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      const refundCount = await tx.refund.count({ where: { paymentId } });
      const invoiceCount = await tx.invoiceDocument.count({ where: { orderId } });
      await evidence();
      expect(await observation()).toMatchObject({ status: 'OBSERVED', actualShippingCostRial: 90n, grossVarianceRial: -10n, customerCollectedOverActualCostRial: 10n });
      expect(await tx.order.findUniqueOrThrow({ where: { id: orderId } })).toEqual(orderBefore);
      expect(await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).toEqual(paymentBefore);
      expect(await tx.refund.count({ where: { paymentId } })).toBe(refundCount);
      expect(await tx.invoiceDocument.count({ where: { orderId } })).toBe(invoiceCount);
      await tx.shippingQuote.delete({ where: { id: quoteId } });
      expect(await tx.shippingReconciliationRevision.count({ where: { orderId, sourceQuoteId: quoteId } })).toBe(1);
    })).rejects.toBe(rollback);
  });
  it('legacy null discount allocation still allows physical evidence but blocks financial observation', async () => {
    let physicalRecorded = false;
    await expect(withFixture(async ({ evidence, observation }) => { expect(await evidence()).toMatchObject({ revision: 1 }); physicalRecorded = true; await observation(); }, { legacyQuote: true })).rejects.toThrow();
    expect(physicalRecorded).toBe(true);
  });
  it('does not turn unknown expense into zero; known evidenced zero is distinct', async () => {
    let physicalRecorded = false;
    await expect(withFixture(async ({ evidence, observation }) => { await evidence({ carrierCostRial: null, carrierCostReference: null, carrierCostRecordedAt: null }); physicalRecorded = true; await observation(); })).rejects.toThrow();
    expect(physicalRecorded).toBe(true);
    await expect(withFixture(async ({ evidence, observation }) => {
      await evidence({ carrierCostRial: 0n, packagingCostRial: 0n });
      expect(await observation({ actualCarrierCostRial: 0n, actualPackagingCostRial: 0n, actualShippingCostRial: 0n, grossVarianceRial: -100n, customerCollectedOverActualCostRial: 100n })).toMatchObject({ actualShippingCostRial: 0n, status: 'OBSERVED' });
    })).rejects.toBe(rollback);
  });
  it('rejects missing recorded provider payment transitions', async () => {
    await expect(withFixture(async ({ evidence, observation }) => { await evidence(); await observation(); }, { missingTransition: true })).rejects.toThrow();
  });
  it('rejects latest evidence mismatch rather than recomputing from stale measurement', async () => {
    await expect(withFixture(async ({ evidence, observation }) => { const prior = await evidence(); await evidence({ revision: 2 }); await observation({ costEvidenceRevisionId: prior.id }); })).rejects.toThrow();
  });
  const invalid: Partial<Evidence>[] = [{ packageCount: 2 }, { grossWeightGrams: 109 }, { outerLengthMm: 0 }, { carrierCostRial: 0n, carrierCostReference: null }, { packagingCostRial: -1n }];
  it.each(invalid)('rejects invalid measured/expense evidence', async patch => { await expect(withFixture(async ({ evidence }) => { await evidence(patch); })).rejects.toThrow(); });
  it('rejects physical evidence for fulfillment not prepared', async () => {
    await expect(withFixture(async ({ evidence }) => { await evidence(); }, { fulfillmentStatus: 'PROCESSING' })).rejects.toThrow();
  });
  it('preserves immutable actor-key command evidence and rejects duplicate or malformed pairs', async () => {
    const key = digest('command-key');
    const fp = digest('payload');
    await expect(withFixture(async ({ tx, orderId, evidence }) => {
      await evidence({ commandKeyHash: key, commandFingerprint: fp });
      expect(await tx.shippingCostEvidenceRevision.findFirst({ where: { orderId } })).toMatchObject({ commandKeyHash: key, commandFingerprint: fp });
      await evidence({ revision: 2, commandKeyHash: key, commandFingerprint: digest('other-payload') });
    })).rejects.toMatchObject({ code: 'P2002' });
    await expect(withFixture(async ({ evidence }) => {
      await evidence({ commandKeyHash: key, commandFingerprint: null });
    })).rejects.toThrow();
    await expect(withFixture(async ({ tx, orderId, evidence }) => {
      await evidence({ commandKeyHash: key, commandFingerprint: fp });
      await tx.$executeRaw`UPDATE "ShippingCostEvidenceRevision" SET "commandKeyHash"=NULL,"commandFingerprint"=NULL WHERE "orderId"=${orderId}`;
    })).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
  });
  it('requires an independent accepted exact-current review for every new observation', async()=>{
    let physicalRecorded=false;
    await expect(withFixture(async({evidence,observation})=>{
      await evidence();physicalRecorded=true;await observation({costEvidenceReviewId:null});
    })).rejects.toThrow();
    expect(physicalRecorded).toBe(true);
    await expect(withFixture(async({evidence,review,observation})=>{
      await evidence();const accepted=await review();
      await review({decision:'REJECTED',carrierReceiptIdentifier:null,reviewReference:null,documentsInspected:false,nonOverlappingCostsConfirmed:false,documentedZeroConfirmed:false});
      await observation({costEvidenceReviewId:accepted.id});
    })).rejects.toThrow();
    await expect(withFixture(async({evidence,review,observation})=>{
      await evidence();const prior=await review();await evidence({revision:2});
      await observation({costEvidenceReviewId:prior.id});
    })).rejects.toThrow();
  });
  it('rejects self-review and impossible zero attestation, even at SQL boundary', async()=>{
    await expect(withFixture(async({tx,actorId,orderId,evidence})=>{
      const e=await evidence();
      await tx.shippingCostEvidenceReview.create({data:{orderId,evidenceRevisionId:e.id,revision:1,status:'REJECTED',documentsInspected:false,nonOverlappingCostsConfirmed:false,
        documentedZeroConfirmed:false,reason:'fixture',actorId,requestId:'fixture',commandKeyHash:digest('key'),commandFingerprint:digest('fp')}});
    })).rejects.toThrow();
    await expect(withFixture(async({evidence,review})=>{await evidence();await review({documentedZeroConfirmed:true});})).rejects.toMatchObject({status:409});
  });
  it('requires the claim to bind carrier and known documents, and freezes claim/review',async()=>{
    await expect(withFixture(async({tx,evidence,review})=>{
      await evidence();const r=await review();
      await tx.$executeRaw`UPDATE "ShippingCostEvidenceReview" SET "reason"='changed' WHERE "id"=${r.id}`;
    })).rejects.toMatchObject({code:'P2010',meta:{code:'23514'}});
    await expect(withFixture(async({tx,evidence,review})=>{
      await evidence();const r=await review();
      await tx.$executeRaw`DELETE FROM "ShippingCarrierReceiptClaim" WHERE "keyHash"=(SELECT "carrierReceiptKeyHash" FROM "ShippingCostEvidenceReview" WHERE "id"=${r.id})`;
    })).rejects.toMatchObject({code:'P2010',meta:{code:'23514'}});
    await expect(withFixture(async({tx,orderId,reviewerId,evidence})=>{
      const e=await evidence();
      const [key]=await tx.$queryRaw<{hash:string}[]>`SELECT shipping_carrier_receipt_key('OTHER','DOCUMENT-1') AS hash`;
      await tx.shippingCarrierReceiptClaim.create({data:{keyHash:key.hash,orderId,firstEvidenceId:e.id,carrier:'OTHER',receiptIdentifier:'DOCUMENT-1',actorId:reviewerId,requestId:'fixture'}});
    })).rejects.toThrow();
  });
  it('rejects normal update/delete of immutable previous evidence and observations', async () => {
    for (const [table, operation] of [['evidence','UPDATE'],['evidence','DELETE'],['observation','UPDATE'],['observation','DELETE']]) {
      await expect(withFixture(async ({ tx, orderId, evidence, observation }) => {
        await evidence(); await observation();
        if (table === 'evidence') {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingCostEvidenceRevision" SET "reason"='edited' WHERE "orderId"=${orderId}`;
          else await tx.$executeRaw`DELETE FROM "ShippingCostEvidenceRevision" WHERE "orderId"=${orderId}`;
        } else {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingReconciliationRevision" SET "reason"='edited' WHERE "orderId"=${orderId}`;
          else await tx.$executeRaw`DELETE FROM "ShippingReconciliationRevision" WHERE "orderId"=${orderId}`;
        }
      })).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
    }
  });
});
