import type { ShippingClass, ShippingPackageDraftInput } from '@iranyaragh/contracts';
import { toAsciiDigits } from '@/lib/orders/staff-order-input';

export const PACKAGE_CLASSES: Record<ShippingClass, string> = {
  STANDARD: 'عادی', HEAVY: 'سنگین', LONG: 'طویل', BULKY: 'حجیم', FRAGILE: 'شکننده', RESTRICTED: 'دارای محدودیت', FREIGHT_ONLY: 'فقط باربری',
};
export const MEASUREMENTS = {
  emptyWeightGrams: 'وزن بسته خالی (گرم)', maxGrossWeightGrams: 'حداکثر وزن ناخالص (گرم)',
  innerLengthMm: 'طول داخلی (میلی‌متر)', innerWidthMm: 'عرض داخلی (میلی‌متر)', innerHeightMm: 'ارتفاع داخلی (میلی‌متر)',
  outerLengthMm: 'طول خارجی (میلی‌متر)', outerWidthMm: 'عرض خارجی (میلی‌متر)', outerHeightMm: 'ارتفاع خارجی (میلی‌متر)',
} as const;
export type MeasurementKey = keyof typeof MEASUREMENTS;
export type PackageDraftFields = { code: string; title: string; reason: string; measuredAt: string; measures: Record<MeasurementKey, string>; classes: ShippingClass[]; protectsFragile: boolean; costKnown: boolean; cost: string; evidence: string };
export function emptyPackageDraft(code = '', title = ''): PackageDraftFields {
  return { code, title, reason: '', measuredAt: '', measures: { emptyWeightGrams: '', maxGrossWeightGrams: '', innerLengthMm: '', innerWidthMm: '', innerHeightMm: '', outerLengthMm: '', outerWidthMm: '', outerHeightMm: '' }, classes: [], protectsFragile: false, costKnown: false, cost: '', evidence: '' };
}
export function validPackageText(value: string, max: number) {
  const text = value.trim().normalize('NFC');
  return text.length > 0 && text.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069<>]/u.test(text);
}
export function buildPackageDraft(fields: PackageDraftFields, expectedRevision: number | null, now: number): ShippingPackageDraftInput | string {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(fields.code) || !validPackageText(fields.title, 120) || !validPackageText(fields.reason, 500)) return 'کد لاتین، عنوان و دلیل معتبر لازم است.';
  const measures = {} as Record<MeasurementKey, number>;
  for (const key of Object.keys(MEASUREMENTS) as MeasurementKey[]) {
    const value = toAsciiDigits(fields.measures[key].trim());
    if (!/^[0-9]{1,10}$/u.test(value) || Number(value) < 1 || Number(value) > 2_147_483_647) return `مقدار صحیح و مثبت برای ${MEASUREMENTS[key]} وارد کنید.`;
    measures[key] = Number(value);
  }
  if (measures.maxGrossWeightGrams <= measures.emptyWeightGrams || measures.outerLengthMm < measures.innerLengthMm || measures.outerWidthMm < measures.innerWidthMm || measures.outerHeightMm < measures.innerHeightMm) return 'وزن ناخالص بیش از وزن خالی و ابعاد خارجی حداقل برابر ابعاد داخلی باشد.';
  if (!fields.classes.length || (fields.classes.includes('FRAGILE') && !fields.protectsFragile)) return 'کلاس‌های حمل و برای کالای شکننده، حفاظت مناسب را مشخص کنید.';
  const measured = new Date(fields.measuredAt);
  const localParts = fields.measuredAt.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/u);
  const actual = [measured.getFullYear(), measured.getMonth() + 1, measured.getDate(), measured.getHours(), measured.getMinutes(), measured.getSeconds()];
  if (!localParts || !Number.isFinite(measured.getTime()) || measured.getTime() > now || actual.some((value, index) => value !== Number(localParts[index + 1] ?? 0))) return 'تاریخ و زمان واقعی اندازه‌گیری باید معتبر و در گذشته یا اکنون باشد.';
  const cost = toAsciiDigits(fields.cost.trim());
  const evidence = fields.evidence.trim();
  if (fields.costKnown && (!/^(0|[1-9][0-9]{0,18})$/u.test(cost) || BigInt(cost) > 9223372036854775807n || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/u.test(evidence))) return 'هزینهٔ معتبر ریالی و شناسهٔ غیرحساس مدرک هزینه لازم است.';
  return { ...measures, title: fields.title.trim().normalize('NFC'), reason: fields.reason.trim().normalize('NFC'), expectedRevision,
    allowedClasses: (Object.keys(PACKAGE_CLASSES) as ShippingClass[]).filter(value => fields.classes.includes(value)), protectsFragile: fields.protectsFragile,
    costRial: fields.costKnown ? cost : null, costEvidenceReference: fields.costKnown ? evidence : null, measuredAt: measured.toISOString() };
}
