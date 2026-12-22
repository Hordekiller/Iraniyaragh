import { BadRequestException } from '@nestjs/common';

const MAX_INT = 2147483647;
const MAX_IRR = 9223372036854775807n;
function invalid(): never { throw new BadRequestException({ code: 'INVALID_SHIPPING_EVIDENCE', message: 'A complete, bounded measurement with explicit cost evidence or null is required.' }); }
function object(raw: unknown, keys: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).length !== keys.length || keys.some(k => !Object.hasOwn(data, k))) invalid();
  return data;
}
function str(raw: unknown, max: number) {
  if (typeof raw !== 'string' || raw.length > max || raw.trim() !== raw || !raw || /[\p{Cc}\p{Cf}]/u.test(raw)) invalid();
  return raw;
}
export function evidenceId(raw: unknown) { return str(raw, 128); }
function integer(raw: unknown, min: number, max = MAX_INT) {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) invalid();
  return raw;
}
function timestamp(raw: unknown) {
  const value = str(raw, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) invalid();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value || date.getTime() > Date.now()) invalid();
  return value;
}
function cost(raw: unknown, measuredAt: string) {
  if (raw === null) return null;
  const data = object(raw, ['amountRial', 'reference', 'recordedAt']);
  const amountRial = str(data.amountRial, 19);
  if (!/^(0|[1-9]\d*)$/.test(amountRial) || BigInt(amountRial) > MAX_IRR) invalid();
  const recordedAt = timestamp(data.recordedAt);
  if (recordedAt < measuredAt) invalid();
  return { amountRial, reference: str(data.reference, 160), recordedAt };
}
export function evidenceInput(raw: unknown) {
  const v = object(raw, ['expectedRevision','fulfillmentId','shipmentId','goodsWeightGrams','packagingWeightGrams','grossWeightGrams',
    'outerLengthMm','outerWidthMm','outerHeightMm','measuredAt','weighingReference','carrier','carrierCost','packagingCost','reason']);
  const measuredAt = timestamp(v.measuredAt);
  const goodsWeightGrams = integer(v.goodsWeightGrams, 1);
  const packagingWeightGrams = integer(v.packagingWeightGrams, 0);
  const grossWeightGrams = integer(v.grossWeightGrams, 1);
  if (goodsWeightGrams + packagingWeightGrams !== grossWeightGrams) invalid();
  const carrier = v.carrier === null ? null : str(v.carrier, 80);
  const carrierCost = cost(v.carrierCost, measuredAt);
  const packagingCost = cost(v.packagingCost, measuredAt);
  if (carrierCost && !carrier) invalid();
  if (BigInt(carrierCost?.amountRial ?? '0') + BigInt(packagingCost?.amountRial ?? '0') > MAX_IRR) invalid();
  return { expectedRevision: v.expectedRevision === null ? null : integer(v.expectedRevision, 1, MAX_INT - 1),
    fulfillmentId: evidenceId(v.fulfillmentId), shipmentId: v.shipmentId === null ? null : evidenceId(v.shipmentId),
    goodsWeightGrams, packagingWeightGrams, grossWeightGrams, outerLengthMm: integer(v.outerLengthMm, 1),
    outerWidthMm: integer(v.outerWidthMm, 1), outerHeightMm: integer(v.outerHeightMm, 1), measuredAt,
    weighingReference: str(v.weighingReference, 160), carrier, carrierCost, packagingCost, reason: str(v.reason, 500) };
}
export function evidenceList(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const v = raw as Record<string, unknown>;
  if (Object.keys(v).some(k => k !== 'beforeRevision' && k !== 'limit')) invalid();
  const numeric = (value: unknown, max: number) => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) invalid();
    return integer(Number(value), 1, max);
  };
  return { beforeRevision: v.beforeRevision === undefined ? undefined : numeric(v.beforeRevision, MAX_INT), limit: v.limit === undefined ? 20 : numeric(v.limit, 100) };
}
export function evidenceRevision(raw: unknown) {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw)) invalid();
  return integer(Number(raw), 1);
}
