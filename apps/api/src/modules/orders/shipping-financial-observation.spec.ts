import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { ShippingFinancialObservationService } from './shipping-financial-observation.service';
import { ShippingFinancialObservationReportService } from './shipping-financial-observation-report.service';
import { observationInput, observationHistoryInput, observationReportInput, requireShippingObservationPolicy } from './shipping-financial-observation.validation';

const policy = { enabled: true, approvedRevision: 'fixture', gatewayEnvironment: 'sandbox', amountCapRial: 1000n,
  maxGrossWeightGrams: 5000,maxOuterDimensionMm: 5000 } as const;
const input = { expectedOrderVersion: 1, expectedEvidenceRevision: 1, expectedReviewId: 'review', expectedObservationRevision: null, reason: 'private reason' };
const context = { actorId: 'finance', requestId: 'request', idempotencyKey: 'fixture-key' };
const payment = { id: 'payment', status: 'PAID', provider: 'zarinpal', amount: 1100n, refundedAmount: 0n, gatewayEnvironment: 'sandbox', referenceId: 'private-gateway-ref' };
const quote = { id: 'quote', consumedAt: new Date('2026-01-01T00:01:00Z'), amount: 100n, shippingDiscount: 0n,
  methodCode: 'post', policyRevision: 'policy', pricePolicyRevision: 'price' };
const order = { id: 'order', status: 'PAID', version: 1, subtotal: 1000n, shipping: 100n, discount: 0n, grandTotal: 1100n,
  shippingQuote: quote, invoiceDocument: null, payments: [payment] };
const evidence = { id: 'measurement', revision: 1, actorId: 'physical', carrierCostRial: 80n, packagingCostRial: 10n,
  grossWeightGrams: 110, outerLengthMm: 100, outerWidthMm: 80, outerHeightMm: 50 };
const review = { id: 'review', orderId: 'order', actorId: 'reviewer', status: 'STAFF_DOCUMENTS_ATTESTED', carrierReceiptKeyHash: 'private' };

function setup(runtimePolicy: unknown = policy) {
  const tx = {
    $executeRaw: vi.fn(), $queryRaw: vi.fn(),
    orderCommandIdempotencyRecord: { findUnique: vi.fn(), create: vi.fn() },
    order: { findUnique: vi.fn(async () => order) },
    shippingCostEvidenceRevision: { findFirst: vi.fn(async () => evidence) },
    shippingCostEvidenceReview: { findFirst: vi.fn(async () => review) },
    shippingReconciliationRevision: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(async (args: { data: Record<string, unknown> }) =>
      ({ ...args.data, id: 'observation', createdAt: new Date('2026-01-01T12:00:00Z') })) },
    paymentTransition: { findMany: vi.fn(async () => [{ id: 'payment-proof' }]) },
    orderTransition: { findMany: vi.fn(async () => [{ id: 'order-proof' }]) },
  };
  const db = { ...tx, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const audit = { record: vi.fn(async () => undefined) };
  const svc = new ShippingFinancialObservationService(db as unknown as PrismaService, audit as unknown as AuditLogService, runtimePolicy);
  return { svc,tx,db,audit };
}

describe('Financial observation strict boundary', () => {
  it('only accepts revision expectations and reason; rejects financial or provider controls', () => {
    expect(observationInput(input)).toEqual(input);
    for (const patch of [{ amountCapRial: '123'}, { customerCollectedShippingRial: '0' }, { providerVerified: true },
      { expectedOrderVersion: -1 }, { expectedEvidenceRevision: 0 }, { expectedObservationRevision: 2147483647 },
      { expectedReviewId: '' }, { reason: ' ' }, { actorId: 'spoof' }, { reason: 'a\u202eb' }]) {
      expect(() => observationInput({...input,...patch})).toThrow();
    }
    expect(() => observationInput(null)).toThrow();
    expect(() => observationInput({ ...input, reason: undefined })).toThrow();
  });
  it('requires explicit approved policy and rejects unsafe runtime settings', () => {
    expect(requireShippingObservationPolicy(policy)).toEqual(policy);
    for (const p of [undefined,null,{}, {...policy,enabled:false}, {...policy,approvedRevision:''}, {...policy,amountCapRial:0n},
      {...policy,amountCapRial: '1000'}, {...policy,amountCapRial:9223372036854775808n}, {...policy,gatewayEnvironment:'disabled'},
      {...policy,maxGrossWeightGrams:0}, {...policy,maxOuterDimensionMm:2147483648}]) expect(() => requireShippingObservationPolicy(p)).toThrow();
  });
  it('bounds report dates and keyset history page lengths precisely', () => {
    expect(observationHistoryInput({})).toEqual({beforeRevision:undefined,limit:20});
    expect(observationHistoryInput({beforeRevision:'2',limit:'100'})).toEqual({beforeRevision:2,limit:100});
    for(const q of [null,{limit:'101'},{beforeRevision:'02'},{offset:'0'}, {limit:['1','2']}]) expect(()=>observationHistoryInput(q)).toThrow();
    expect(observationReportInput({from:'2026-01-01',toExclusive:'2026-02-01'}).from.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    for(const q of [{from:'2026-02-30',toExclusive:'2026-03-10'},{from:'2026-01-01',toExclusive:'2026-02-02'},
      {from:'2026-01-01',toExclusive:'2026-01-01'},{from:'2026-01-01T00:00:00.000Z',toExclusive:'2026-01-02'},{from:'2026-01-01',toExclusive:'2026-01-02',amount:'100'}])
      expect(()=>observationReportInput(q)).toThrow();
  });
});

describe('Documentary paid allocation observation', () => {
  it('calculates exact IRR and atomically stores observation, audit and replay only', async () => {
    const {svc,tx,audit} = setup();
    const result = await svc.record('order',input,context);
    expect(result.data.observation).toMatchObject({ status:'OBSERVED', estimatedShippingRial:'100', actualShippingCostRial:'90',
      grossVarianceRial:'-10', customerCollectedOverActualCostRial:'10', providerVerified:false, financialAdjustmentAuthorized:false });
    expect(tx.shippingReconciliationRevision.create).toHaveBeenCalledWith({data:expect.objectContaining({status:'OBSERVED', costEvidenceReviewId:'review',
      paymentId:'payment', amountCapRial:1000n, sourceOrderVersion:1, actualShippingCostRial:90n,
      sourcePaymentTransitionId:'payment-proof', sourceOrderTransitionId:'order-proof', invoiceId:null })});
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(tx.orderCommandIdempotencyRecord.create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('private');
  });
  it('same key exact replay does not write, altered input or actor conflicts',async()=>{
    const {svc,tx,audit} = setup();
    const first = await svc.record('order',input,context);
    const call = tx.orderCommandIdempotencyRecord.create.mock.calls[0][0] as {data:Record<string,unknown>};
    tx.orderCommandIdempotencyRecord.findUnique.mockResolvedValue(call.data);
    expect(await svc.record('order',input,context)).toEqual(first);
    await expect(svc.record('order',{...input,reason:'changed'},context)).rejects.toMatchObject({status:409});
    await expect(svc.record('order',input,{...context,actorId:'another'})).rejects.toMatchObject({status:409});
    expect(tx.shippingReconciliationRevision.create).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
  it('closed policy and missing actor fail before accessing database',async()=>{
    const {svc,db}=setup(null);
    await expect(svc.record('order',input,context)).rejects.toMatchObject({status:503});
    await expect(svc.history('order',{})).rejects.toMatchObject({status:503});
    expect(db.$transaction).not.toHaveBeenCalled();
    const active=setup();
    await expect(active.svc.record('order',input,{...context,actorId:''})).rejects.toMatchObject({status:500});
    expect(active.db.$transaction).not.toHaveBeenCalled();
  });
  it.each(['missing-order','order-status','order-version','missing-quote','legacy-quote','shipping-mismatch','payment-env','multiple-payments',
    'missing-ref','unverifiable-payment','missing-evidence','same-actor','evidence-version','unknown-cost','too-heavy','oversize',
    'missing-review','wrong-review','review-rejected','review-self','wrong-order','no-claim','stale-observation','same-review','missing-payment-proof',
    'ambiguous-order-proof','amount-over-cap'])('rejects %s without creating or auditing',async scenario=>{
    const {svc,tx,audit}=setup();
    const mockOrder = (patch: Partial<typeof order>)=>tx.order.findUnique.mockResolvedValue({...order,...patch} as never);
    const mockEvidence = (patch: Partial<typeof evidence>)=>tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({...evidence,...patch} as never);
    const mockReview = (patch: Partial<typeof review>)=>tx.shippingCostEvidenceReview.findFirst.mockResolvedValue({...review,...patch} as never);
    if(scenario==='missing-order')tx.order.findUnique.mockResolvedValue(null as never);
    if(scenario==='order-status')mockOrder({status:'RETURNED'});
    if(scenario==='order-version')mockOrder({version:2});
    if(scenario==='missing-quote')mockOrder({shippingQuote:null as never});
    if(scenario==='legacy-quote')mockOrder({shippingQuote:{...quote,shippingDiscount:null as never}});
    if(scenario==='shipping-mismatch')mockOrder({shipping:101n});
    if(scenario==='payment-env')mockOrder({payments:[{...payment,gatewayEnvironment:'live'}]});
    if(scenario==='multiple-payments')mockOrder({payments:[payment,payment]});
    if(scenario==='missing-ref')mockOrder({payments:[{...payment,referenceId:''}]});
    if(scenario==='unverifiable-payment')mockOrder({payments:[{...payment,refundedAmount:1n}]});
    if(scenario==='missing-evidence')tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue(null as never);
    if(scenario==='same-actor')mockEvidence({actorId:'finance'});
    if(scenario==='evidence-version')mockEvidence({revision:2});
    if(scenario==='unknown-cost')mockEvidence({carrierCostRial:null as never});
    if(scenario==='too-heavy')mockEvidence({grossWeightGrams:5001});
    if(scenario==='oversize')mockEvidence({outerWidthMm:5001});
    if(scenario==='missing-review')tx.shippingCostEvidenceReview.findFirst.mockResolvedValue(null as never);
    if(scenario==='wrong-review')mockReview({id:'other'});
    if(scenario==='review-rejected')mockReview({status:'REJECTED'});
    if(scenario==='review-self')mockReview({actorId:'physical'});
    if(scenario==='wrong-order')mockReview({orderId:'other'});
    if(scenario==='no-claim')mockReview({carrierReceiptKeyHash:null as never});
    if(scenario==='stale-observation')tx.shippingReconciliationRevision.findFirst.mockResolvedValue({id:'prev',revision:1,costEvidenceReviewId:'other'});
    if(scenario==='same-review')tx.shippingReconciliationRevision.findFirst.mockResolvedValue({id:'prev',revision:1,costEvidenceReviewId:'review'});
    if(scenario==='missing-payment-proof')tx.paymentTransition.findMany.mockResolvedValue([]);
    if(scenario==='ambiguous-order-proof')tx.orderTransition.findMany.mockResolvedValue([{id:'a'},{id:'b'}]);
    if(scenario==='amount-over-cap')mockEvidence({carrierCostRial:1000n,packagingCostRial:1n});
    await expect(svc.record('order',scenario==='same-review'?{...input,expectedObservationRevision:1}:input,context))
      .rejects.toMatchObject({status:scenario==='missing-order'?404:409});
    expect(tx.shippingReconciliationRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('database refusal is sanitized; never publishes raw database failure',async()=>{
    const{svc,tx,audit}=setup();
    tx.shippingReconciliationRevision.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('private',{code:'P2004',clientVersion:'test'}));
    await expect(svc.record('order',input,context)).rejects.toMatchObject({ status:409 });
    tx.shippingReconciliationRevision.create.mockRejectedValue(new Error('private'));
    await expect(svc.record('order',input,context)).rejects.toMatchObject({ status:500,response:{code:'SHIPPING_OBSERVATION_UNAVAILABLE'} });
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('history paging is immutable and private references absent',async()=>{
    const {svc,tx}=setup();
    await svc.record('order',input,context);
    const row=await tx.shippingReconciliationRevision.create.mock.results[0].value;
    tx.shippingReconciliationRevision.findMany.mockResolvedValue([{...row,revision:3},{...row,revision:2}]);
    expect(await svc.history('order',{limit:'1'})).toMatchObject({data:{items:[{revision:3}],nextBeforeRevision:3,immutableHistoricalSnapshots:true}});
    tx.order.findUnique.mockResolvedValue(null as never);
    await expect(svc.history('order',{})).rejects.toMatchObject({status:404});
  });
});

describe('Read-only operational reporting',()=>{
  it('sets read-only and returns decimal strings with historical snapshot semantics',async()=>{
    const tx={$executeRaw:vi.fn(),$queryRaw:vi.fn(async()=>[{cohortOrderCount:'2',observedGrossVarianceRial:'92233720368547758080'}])};
    const db={$transaction:vi.fn(async(fn:(t:typeof tx)=>unknown)=>fn(tx))};
    const s=new ShippingFinancialObservationReportService(db as unknown as PrismaService,policy);
    await expect(s.report({from:'2026-01-01',toExclusive:'2026-01-02'})).resolves.toMatchObject({data:{amountBasis:'LATEST_HISTORICAL_OBSERVATION_PER_ORDER',financialAdjustmentAuthorized:false,counts:{observedGrossVarianceRial:'92233720368547758080'}}});
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    tx.$queryRaw.mockResolvedValue([]);
    await expect(s.report({from:'2026-01-01',toExclusive:'2026-01-02'})).rejects.toMatchObject({status:500});
  });
});
