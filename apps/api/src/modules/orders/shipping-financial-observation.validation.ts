import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { MAX_DB_IRR } from './shipping-cost-reconciliation';

const MAX_INT = 2147483647;
const DAY_MS = 86400000;
const invalid = () => new BadRequestException({ code: 'INVALID_SHIPPING_OBSERVATION', message: 'Provide exact observation revisions and a bounded reason or reporting interval.' });
const disabled = () => new ServiceUnavailableException({ code: 'SHIPPING_OBSERVATION_DISABLED', message: 'The approved documentary financial observation policy is not available.' });

function exactObject(raw: unknown, allowed: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).length !== allowed.length || allowed.some(k => !Object.hasOwn(data, k))) throw invalid();
  return data;
}
function safeText(value: unknown, max: number) {
  if (typeof value !== 'string' || !value || value.length > max || value.trim() !== value || /[\p{Cc}\p{Cf}]/u.test(value)) throw invalid();
  return value;
}
function integer(value: unknown, min: number, max = MAX_INT) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw invalid();
  return value;
}
export function observationInput(raw: unknown) {
  const data = exactObject(raw, ['expectedOrderVersion', 'expectedEvidenceRevision', 'expectedReviewId', 'expectedObservationRevision', 'reason']);
  return {
    expectedOrderVersion: integer(data.expectedOrderVersion, 0),
    expectedEvidenceRevision: integer(data.expectedEvidenceRevision, 1),
    expectedReviewId: safeText(data.expectedReviewId, 128),
    expectedObservationRevision: data.expectedObservationRevision === null ? null : integer(data.expectedObservationRevision, 1, MAX_INT - 1),
    reason: safeText(data.reason, 500),
  };
}
export function observationHistoryInput(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).some(k => k !== 'beforeRevision' && k !== 'limit')) throw invalid();
  const number = (value: unknown, max: number) => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) throw invalid();
    return integer(Number(value), 1, max);
  };
  return { beforeRevision: data.beforeRevision === undefined ? undefined : number(data.beforeRevision, MAX_INT),
    limit: data.limit === undefined ? 20 : number(data.limit, 100) };
}
export function observationReportInput(raw: unknown) {
  const data = exactObject(raw, ['from', 'toExclusive']);
  const parseDate = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid();
    const date = new Date(value + 'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid();
    return date;
  };
  const from = parseDate(data.from), toExclusive = parseDate(data.toExclusive);
  if (toExclusive.getTime() <= from.getTime() || toExclusive.getTime() - from.getTime() > DAY_MS * 31) throw invalid();
  return { from, toExclusive };
}

/** Never populated from HTTP input. A separately approved runtime policy must
 * define explicit physical bounds and the documentary observation IRR cap. */
export type ShippingFinancialObservationPolicy = Readonly<{
  enabled: true;
  approvedRevision: string;
  gatewayEnvironment: 'sandbox' | 'live';
  amountCapRial: bigint;
  maxGrossWeightGrams: number;
  maxOuterDimensionMm: number;
}>;
export const SHIPPING_FINANCIAL_OBSERVATION_POLICY = Symbol('SHIPPING_FINANCIAL_OBSERVATION_POLICY');

export function requireShippingObservationPolicy(raw: unknown): ShippingFinancialObservationPolicy {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw disabled();
  const p = raw as Partial<ShippingFinancialObservationPolicy>;
  if (p.enabled !== true || typeof p.approvedRevision !== 'string' ||
      !/^[A-Za-z0-9._:-]{1,100}$/.test(p.approvedRevision) ||
      (p.gatewayEnvironment !== 'sandbox' && p.gatewayEnvironment !== 'live') ||
      typeof p.amountCapRial !== 'bigint' || p.amountCapRial <= 0n || p.amountCapRial > MAX_DB_IRR ||
      typeof p.maxGrossWeightGrams !== 'number' || !Number.isInteger(p.maxGrossWeightGrams) ||
      p.maxGrossWeightGrams <= 0 || p.maxGrossWeightGrams > MAX_INT ||
      typeof p.maxOuterDimensionMm !== 'number' || !Number.isInteger(p.maxOuterDimensionMm) ||
      p.maxOuterDimensionMm <= 0 || p.maxOuterDimensionMm > MAX_INT) throw disabled();
  return { enabled: true, approvedRevision: p.approvedRevision, gatewayEnvironment: p.gatewayEnvironment,
    amountCapRial: p.amountCapRial, maxGrossWeightGrams: p.maxGrossWeightGrams, maxOuterDimensionMm: p.maxOuterDimensionMm };
}
