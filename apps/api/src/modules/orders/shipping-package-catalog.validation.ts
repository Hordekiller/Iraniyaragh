import { BadRequestException } from '@nestjs/common';
import type { ShippingClass, ShippingPackageDraftInput, ShippingPackageStatusInput } from '@iranyaragh/contracts';

export const PACKAGE_CLASSES: readonly ShippingClass[] = ['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY'];
const MAX_INT = 2147483647;
const MAX_IRR = 9223372036854775807n;
const CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const invalid = () => new BadRequestException({ code: 'INVALID_REQUEST', message: 'Explicit measured packaging evidence, current revision and bounded input are required.' });
function record(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || Object.keys(input).some(k => !keys.includes(k))) throw invalid();
  return input as Record<string, unknown>;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string') throw invalid();
  const normalized = value.trim().normalize('NFC');
  if (!normalized || normalized.length > max || /[\p{Cc}\u202a-\u202e\u2066-\u2069<>]/u.test(normalized)) throw invalid();
  return normalized;
}
function integer(value: unknown, max = MAX_INT): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) throw invalid();
  return value;
}
export function packageCode(value: unknown): string {
  if (typeof value !== 'string' || !CODE.test(value)) throw invalid();
  return value;
}
export function packageListInput(raw: unknown) {
  const query = record(raw, ['afterCode', 'limit']);
  const afterCode = query.afterCode === undefined ? null : packageCode(query.afterCode);
  const limit = query.limit === undefined ? 25 : typeof query.limit === 'string' && /^[1-9][0-9]{0,2}$/u.test(query.limit) ? integer(Number(query.limit), 100) : integer(query.limit, 100);
  return { afterCode, limit };
}
export function packageStatusInput(raw: unknown): ShippingPackageStatusInput {
  const input = record(raw, ['expectedRevision', 'reason']);
  return { expectedRevision: integer(input.expectedRevision, MAX_INT - 1), reason: text(input.reason, 500) };
}
export function packageDraftInput(raw: unknown, now = new Date()): ShippingPackageDraftInput {
  const keys = ['expectedRevision', 'reason', 'title', 'emptyWeightGrams', 'innerLengthMm', 'innerWidthMm', 'innerHeightMm', 'outerLengthMm', 'outerWidthMm', 'outerHeightMm', 'maxGrossWeightGrams', 'allowedClasses', 'protectsFragile', 'costRial', 'costEvidenceReference', 'measuredAt'];
  const input = record(raw, keys);
  const expectedRevision = input.expectedRevision === null ? null : integer(input.expectedRevision, MAX_INT - 1);
  const title = text(input.title, 120), reason = text(input.reason, 500);
  const emptyWeightGrams = integer(input.emptyWeightGrams), maxGrossWeightGrams = integer(input.maxGrossWeightGrams);
  const innerLengthMm = integer(input.innerLengthMm), innerWidthMm = integer(input.innerWidthMm), innerHeightMm = integer(input.innerHeightMm);
  const outerLengthMm = integer(input.outerLengthMm), outerWidthMm = integer(input.outerWidthMm), outerHeightMm = integer(input.outerHeightMm);
  if (maxGrossWeightGrams <= emptyWeightGrams || outerLengthMm < innerLengthMm || outerWidthMm < innerWidthMm || outerHeightMm < innerHeightMm || typeof input.protectsFragile !== 'boolean') throw invalid();
  const classes = input.allowedClasses;
  if (!Array.isArray(classes) || !classes.length || classes.length > PACKAGE_CLASSES.length || new Set(classes).size !== classes.length || !classes.every(c => PACKAGE_CLASSES.includes(c)) || (classes.includes('FRAGILE') && !input.protectsFragile)) throw invalid();
  const allowedClasses = PACKAGE_CLASSES.filter(c => classes.includes(c));
  const costRial = input.costRial;
  if (costRial !== null && (typeof costRial !== 'string' || !/^(0|[1-9][0-9]{0,18})$/u.test(costRial) || BigInt(costRial) > MAX_IRR)) throw invalid();
  const costEvidenceReference = input.costEvidenceReference === null ? null : text(input.costEvidenceReference, 120);
  if ((costRial === null) !== (costEvidenceReference === null)) throw invalid();
  if (costEvidenceReference !== null && !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/u.test(costEvidenceReference)) throw invalid();
  if (typeof input.measuredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(input.measuredAt)) throw invalid();
  const measured = new Date(input.measuredAt);
  if (!Number.isFinite(measured.getTime()) || measured > now || measured.toISOString() !== input.measuredAt.replace(/Z$/u, input.measuredAt.includes('.') ? 'Z' : '.000Z')) throw invalid();
  return { expectedRevision, reason, title, emptyWeightGrams, innerLengthMm, innerWidthMm, innerHeightMm, outerLengthMm, outerWidthMm, outerHeightMm, maxGrossWeightGrams, allowedClasses, protectsFragile: input.protectsFragile, costRial, costEvidenceReference, measuredAt: measured.toISOString() };
}
