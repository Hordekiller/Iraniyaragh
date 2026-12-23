import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { ShippingCostEvidenceService } from './shipping-cost-evidence.service';
import { evidenceInput, evidenceList } from './shipping-cost-evidence.validation';

const measuredAt = '2026-01-01T10:00:00.000Z';
const reference = 'private-measurement-reference';
const input = { expectedRevision: null, fulfillmentId: 'f1', shipmentId: null, goodsWeightGrams: 900, packagingWeightGrams: 100, grossWeightGrams: 1000,
  outerLengthMm: 200, outerWidthMm: 100, outerHeightMm: 100, measuredAt, weighingReference: reference, carrier: null,
  carrierCost: null, packagingCost: { amountRial: '0', reference: 'private-zero-receipt', recordedAt: measuredAt }, reason: 'private reason' };
const context = { actorId: 'staff-1', requestId: 'req-1', idempotencyKey: 'key-1' };
function setup() {
  const order = { status: 'PAID', fulfillment: { id: 'f1', status: 'READY_TO_SHIP' }, shipment: null, payments: [{ id: 'p' }],
    items: [{ quantity: 1, fulfillmentPick: { quantity: 1, fulfillmentId: 'f1' } }] };
  const tx = { $executeRaw: vi.fn(), $queryRaw: vi.fn(), order: { findUnique: vi.fn(async () => order) },
    stockReservation: { count: vi.fn(async () => 1) },
    shippingCostEvidenceRevision: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(),
      create: vi.fn(async (arg: { data: Record<string, unknown> }) => ({ ...arg.data, id: 'rev1', createdAt: new Date(measuredAt) })) } };
  const db = { ...tx, $transaction: vi.fn(async (op: (arg: typeof tx) => unknown) => op(tx)) };
  const audit = { record: vi.fn(async (input: unknown, tx: unknown) => { void input; void tx; }) };
  const service = new ShippingCostEvidenceService(db as unknown as PrismaService, audit as unknown as AuditLogService);
  return { service, tx, db, audit, order };
}
describe('Shipping cost evidence validation', () => {
  it('distinguishes known zero from unknown; canonical timestamps and exact measured totals', () => {
    expect(evidenceInput(input)).toMatchObject({ carrierCost: null, packagingCost: { amountRial: '0' } });
    expect(evidenceList({ limit: '100', beforeRevision: '2' })).toEqual({ limit: 100, beforeRevision: 2 });
  });
  it.each([
    { grossWeightGrams: 999 }, { goodsWeightGrams: -1 }, { outerLengthMm: 0 }, { packagingWeightGrams: 1.5 },
    { carrierCost: { amountRial: '0', reference: 'carrier', recordedAt: measuredAt } },
    { packagingCost: { amountRial: 0, reference: 'receipt', recordedAt: measuredAt } },
    { packagingCost: { amountRial: '00', reference: 'receipt', recordedAt: measuredAt } },
    { packagingCost: { amountRial: '9223372036854775808', reference: 'receipt', recordedAt: measuredAt } },
    { packagingCost: { amountRial: '0', reference: '', recordedAt: measuredAt } },
    { measuredAt: '2026-02-31T10:00:00.000Z' }, { expectedRevision: 0 }, { customerChargeRial: '100' },
  ])('rejects invalid input %j', patch => expect(() => evidenceInput({ ...input, ...patch })).toThrow());
  it.each([{ limit: '101' }, { limit: ['1','2'] }, { beforeRevision: '0' }, { query: 'private' }])('bounds list %j', query => expect(() => evidenceList(query)).toThrow());
});
describe('Shipping physical-only staff commands', () => {
  it('records a measured revision without monetary/state writes or leaking private references', async () => {
    const { service, tx, audit } = setup();
    const res = await service.record('order-1', input, context);
    expect(res.data.measurement).toMatchObject({ revision: 1, carrierCostRial: null, packagingCostRial: '0', evidenceStatus: 'STAFF_RECORDED_NOT_VERIFIED' });
    expect(JSON.stringify(res)).not.toContain('private');
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain('private');
    expect(tx.shippingCostEvidenceRevision.create).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEvidenceRevision.create.mock.calls[0][0].data).toMatchObject({ carrierCostRial: null, packagingCostRial: 0n, commandKeyHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });
  it('same actor/key and exact input replays previous immutable record with no new audit', async () => {
    const { service, tx, audit } = setup();
    const first = await service.record('order-1', input, context);
    const previous = await tx.shippingCostEvidenceRevision.create.mock.results[0].value;
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue(previous);
    expect(await service.record('order-1', input, { ...context, requestId: 'req-2' })).toEqual(first);
    await expect(service.record('order-1', { ...input, reason: 'different' }, context)).rejects.toMatchObject({ status: 409 });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEvidenceRevision.create).toHaveBeenCalledTimes(1);
  });
  it.each(['unpaid','unpicked','wrong-fulfillment','unconsumed','stale','wrong-shipment'])('blocks %s before evidence or audit writes', async reason => {
    const { service, order, tx, audit } = setup();
    let data: unknown = input;
    if (reason === 'unpaid') order.status = 'PENDING_PAYMENT';
    if (reason === 'unpicked') order.items[0].fulfillmentPick.quantity = 0;
    if (reason === 'wrong-fulfillment') data = { ...input, fulfillmentId: 'wrong' };
    if (reason === 'wrong-shipment') data = { ...input, shipmentId: 'wrong' };
    if (reason === 'unconsumed') tx.stockReservation.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    if (reason === 'stale') tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({ revision: 1 });
    await expect(service.record('order-1', data, context)).rejects.toMatchObject({ status: 409 });
    expect(tx.shippingCostEvidenceRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('returns source references only from private detail, bounded list omits them', async () => {
    const { service, tx } = setup();
    await service.record('order-1', input, context);
    const row = await tx.shippingCostEvidenceRevision.create.mock.results[0].value;
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue(row);
    tx.shippingCostEvidenceRevision.findMany.mockResolvedValue([row]);
    expect(JSON.stringify(await service.list('order-1', {}))).not.toContain('private');
    expect(await service.read('order-1', '1')).toMatchObject({ data: { measurement: { weighingReference: reference, reason: 'private reason' } } });
  });
});

describe('physical evidence dispatch and history safety',()=>{
  it('appends a current dispatched measurement with exact carrier, known carrier cost and unknown packaging',async()=>{
    const{service,tx,order,audit}=setup();
    order.fulfillment.status='SHIPPED';
    tx.order.findUnique.mockResolvedValue({...order,shipment:{id:'s1',fulfillmentId:'f1',carrier:'Post'}} as never);
    tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({id:'old-revision',revision:1});
    const next={...input,expectedRevision:1,shipmentId:'s1',carrier:'Post',carrierCost:{amountRial:'123',reference:'private-carrier',recordedAt:measuredAt},packagingCost:null};
    const result=await service.record('order-1',next,context);
    expect(result.data.measurement).toMatchObject({revision:2,shipmentId:'s1',carrierCostRial:'123',packagingCostRial:null,evidenceStatus:'STAFF_RECORDED_NOT_VERIFIED'});
    expect(JSON.stringify(result)).not.toContain('private');
    expect(tx.shippingCostEvidenceRevision.create.mock.calls[0][0].data).toMatchObject({carrierCostRial:123n,packagingCostRial:null,packagingCostReference:null,packagingCostRecordedAt:null});
    expect(audit.record.mock.calls[0][0]).toMatchObject({metadata:{previousRevisionId:'old-revision',carrierCostRecorded:true,packagingCostRecorded:false,externallyVerified:false}});
  });
  it.each(['carrier-mismatch','shipment-fulfillment-mismatch','prepared-with-shipment','dispatched-without-shipment'])('rejects %s before recording physical evidence',async scenario=>{
    const{service,tx,order,audit}=setup();
    const shipment={id:'s1',fulfillmentId:scenario==='shipment-fulfillment-mismatch'?'other':'f1',carrier:scenario==='carrier-mismatch'?'Other':'Post'};
    order.fulfillment.status=scenario==='prepared-with-shipment'?'READY_TO_SHIP':'SHIPPED';
    const missingShipment=scenario==='dispatched-without-shipment';
    tx.order.findUnique.mockResolvedValue({...order,shipment:missingShipment?null:shipment} as never);
    await expect(service.record('order-1',{...input,shipmentId:missingShipment?null:'s1',carrier:'Post'},context)).rejects.toMatchObject({status:409});
    expect(tx.shippingCostEvidenceRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('uses the bounded descending cursor and reports missing records without fabricated details',async()=>{
    const{service,tx,audit}=setup();
    await service.record('order-1',input,context);
    const row=await tx.shippingCostEvidenceRevision.create.mock.results[0].value;
    tx.shippingCostEvidenceRevision.findMany.mockResolvedValue([{...row,revision:3,id:'last'},{...row,revision:2,id:'older'}]);
    const page=await service.list('order-1',{limit:'1',beforeRevision:'4'});
    expect(page.data.nextBeforeRevision).toBe(3);
    expect(page.data.items).toHaveLength(1);
    expect(tx.shippingCostEvidenceRevision.findMany).toHaveBeenCalledWith({where:{orderId:'order-1',revision:{lt:4}},orderBy:{revision:'desc'},take:2});
    expect(JSON.stringify(page)).not.toContain('private');
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue(null);
    await expect(service.read('order-1','1')).rejects.toMatchObject({status:404,response:{code:'NOT_FOUND'}});
    tx.order.findUnique.mockResolvedValue(null as never);
    await expect(service.list('order-1',{})).rejects.toMatchObject({status:404});
    await expect(service.record('order-1',input,{...context,idempotencyKey:'new'})).rejects.toMatchObject({status:404});
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
  it('blocks untracked requests and sanitizes unexpected database failures',async()=>{
    const{service,tx,db,audit}=setup();
    await expect(service.record('order-1',input,{...context,requestId:'no-request-id'})).rejects.toMatchObject({status:500,response:{code:'SHIPPING_EVIDENCE_UNAVAILABLE'}});
    expect(db.$transaction).not.toHaveBeenCalled();
    tx.shippingCostEvidenceRevision.create.mockRejectedValueOnce(new Error('private DB error'));
    await expect(service.record('order-1',input,context)).rejects.toMatchObject({status:500,response:{code:'SHIPPING_EVIDENCE_UNAVAILABLE',message:'Measurement could not be confirmed; retry with the same key.'}});
    expect(audit.record).not.toHaveBeenCalled();
  });
});
