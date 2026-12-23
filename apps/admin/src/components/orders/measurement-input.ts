import type { MeasurementInput } from '@/lib/shipments/shipping-measurements-api';

const maxInt = 2147483647;
const maxMoney = 9223372036854775807n;
export type ExpenseDraft = { known: boolean; amount: string; reference: string; at: string };
export const emptyExpense = (): ExpenseDraft => ({ known: false, amount: '', reference: '', at: '' });
export const emptyMeasurement = () => ({
  goodsWeightGrams: '', packagingWeightGrams: '', grossWeightGrams: '',
  outerLengthMm: '', outerWidthMm: '', outerHeightMm: '', measuredAt: '',
  weighingReference: '', carrier: '', reason: '', carrierCost: emptyExpense(), packagingCost: emptyExpense(),
});
export type MeasurementDraft = ReturnType<typeof emptyMeasurement>;
const invalid = () => { throw new Error('وزن، ابعاد، زمان و مستندات هزینه را با مقادیر معتبر و کامل وارد کنید.'); };
function int(value: string, min: number): number {
  const numeric = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(numeric) || numeric < min || numeric > maxInt) invalid();
  return numeric;
}
function str(value: string, max: number): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\p{Cc}\p{Cf}]/u.test(trimmed)) invalid();
  return trimmed;
}
function date(value: string): string {
  const time = new Date(value);
  if (!value || !Number.isFinite(time.getTime()) || time.getTime() > Date.now()) invalid();
  return time.toISOString();
}
function expense(draft: ExpenseDraft, measuredAt: string) {
  if (!draft.known) return null;
  if (!/^(0|[1-9]\d{0,18})$/.test(draft.amount) || BigInt(draft.amount) > maxMoney) invalid();
  const recordedAt = date(draft.at);
  if (recordedAt < measuredAt) invalid();
  return { amountRial: draft.amount, reference: str(draft.reference, 160), recordedAt };
}
export function measurementInput(draft: MeasurementDraft, identity: Pick<MeasurementInput, 'expectedRevision' | 'fulfillmentId' | 'shipmentId'>, existingCarrier: string | null): MeasurementInput {
  const goodsWeightGrams = int(draft.goodsWeightGrams, 1);
  const packagingWeightGrams = int(draft.packagingWeightGrams, 0);
  const grossWeightGrams = int(draft.grossWeightGrams, 1);
  if (goodsWeightGrams + packagingWeightGrams !== grossWeightGrams) invalid();
  const measuredAt = date(draft.measuredAt);
  const carrier = existingCarrier ?? (draft.carrier.trim() ? str(draft.carrier, 80) : null);
  const carrierCost = expense(draft.carrierCost, measuredAt);
  const packagingCost = expense(draft.packagingCost, measuredAt);
  if ((carrierCost && !carrier) || BigInt(carrierCost?.amountRial ?? '0') + BigInt(packagingCost?.amountRial ?? '0') > maxMoney) invalid();
  return {
    ...identity, goodsWeightGrams, packagingWeightGrams, grossWeightGrams,
    outerLengthMm: int(draft.outerLengthMm, 1), outerWidthMm: int(draft.outerWidthMm, 1), outerHeightMm: int(draft.outerHeightMm, 1),
    measuredAt, carrier, carrierCost, packagingCost, weighingReference: str(draft.weighingReference, 160), reason: str(draft.reason, 500),
  };
}
