import type { FactoryPackEvidence, FactoryCartonEvidence, FactoryPackageMeasurement, ProductVariant, SkuPackingOrientation, SkuPackingStacking, SkuPackingMixing, VariantPackingEvidence, VariantPackingUpdate } from '@iranyaragh/contracts';
import { toAsciiDigits } from '@/lib/orders/staff-order-input';

export const MEASUREMENT_FIELDS = { grossGrams: 'وزن ناخالص (گرم)', lengthMm: 'طول خارجی (میلی‌متر)', widthMm: 'عرض خارجی (میلی‌متر)', heightMm: 'ارتفاع خارجی (میلی‌متر)' } as const;
export type MeasurementKey = keyof typeof MEASUREMENT_FIELDS;
export const ORIENTATIONS: Record<SkuPackingOrientation, string> = { FIXED: 'بدون چرخش', UPRIGHT_90: 'عمودی با چرخش ۹۰ درجه', ALL_ORTHOGONAL: 'تمام جهت‌های عمود' };
export const STACKING: Record<SkuPackingStacking, string> = { SINGLE_LAYER_ONLY: 'فقط یک لایه', STACKING_ALLOWED: 'چیدمان چندلایه مجاز' };
export const MIXING: Record<SkuPackingMixing, string> = { DEDICATED: 'بسته‌بندی اختصاصی', SAME_GROUP: 'ترکیب فقط با گروه سازگار' };
export type PackFields = { known: boolean; units: string; measured: boolean; dimensions: Record<MeasurementKey, string> };
export type PackingFields = { factoryPack: PackFields; carton: PackFields; contains: '' | 'yes' | 'no'; handlingKnown: boolean; orientation: SkuPackingOrientation | ''; stacking: SkuPackingStacking | ''; mixing: SkuPackingMixing | ''; group: string };
function packageFields(pkg: FactoryPackEvidence | null | undefined): PackFields {
  const measurement = pkg?.measurement;
  return { known: pkg != null, units: pkg ? String(pkg.units) : '', measured: measurement != null,
    dimensions: { grossGrams: measurement ? String(measurement.grossGrams) : '', lengthMm: measurement ? String(measurement.lengthMm) : '', widthMm: measurement ? String(measurement.widthMm) : '', heightMm: measurement ? String(measurement.heightMm) : '' } };
}
export function packingFields(value?: VariantPackingEvidence): PackingFields {
  return { factoryPack: packageFields(value?.factoryPack), carton: packageFields(value?.carton), contains: value?.carton?.containsFactoryPacks === true ? 'yes' : value?.carton?.containsFactoryPacks === false ? 'no' : '',
    handlingKnown: value?.handling != null, orientation: value?.handling?.orientation ?? '', stacking: value?.handling?.stacking ?? '', mixing: value?.handling?.mixing ?? '', group: value?.handling?.compatibilityGroup ?? '' };
}
function integer(value: string) {
  const normalized = toAsciiDigits(value.trim());
  const parsed = Number(normalized);
  return /^[0-9]{1,10}$/u.test(normalized) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : null;
}
function parsePack(fields: PackFields, name: string): FactoryPackEvidence | string | null {
  if (!fields.known) return null;
  const units = integer(fields.units);
  if (units === null) return `تعداد ${name} باید عدد صحیح مثبت باشد.`;
  if (!fields.measured) return { units, measurement: null };
  const dimensions = {} as FactoryPackageMeasurement;
  for (const field of Object.keys(MEASUREMENT_FIELDS) as MeasurementKey[]) {
    const value = integer(fields.dimensions[field]);
    if (value === null) return `${name}: وزن ناخالص و هر سه بُعد خارجی را کامل و معتبر وارد کنید.`;
    dimensions[field] = value;
  }
  return { units, measurement: dimensions };
}
export function packingEditable(variant: ProductVariant) {
  return variant.inventoryUnit === 'PIECE' && variant.packing !== undefined && typeof variant.version === 'number' && Number.isSafeInteger(variant.version) && variant.version >= 0;
}
export function buildPackingUpdate(fields: PackingFields, variant: ProductVariant, verify: boolean): VariantPackingUpdate | string {
  if (!packingEditable(variant)) return 'واحد عددی و نسخهٔ معتبر باید از سرور دریافت شود.';
  const factoryPack = parsePack(fields.factoryPack, 'بسته کارخانه');
  if (typeof factoryPack === 'string') return factoryPack;
  const cartonPack = parsePack(fields.carton, 'کارتن کارخانه');
  if (typeof cartonPack === 'string') return cartonPack;
  const carton: FactoryCartonEvidence | null = cartonPack && { ...cartonPack, containsFactoryPacks: fields.contains === '' ? null : fields.contains === 'yes' };
  if (carton?.containsFactoryPacks === true) {
    if (!factoryPack || carton.units < factoryPack.units || carton.units % factoryPack.units !== 0) return 'کارتن شامل بسته باید تعداد صحیح بستهٔ کامل و شناخته‌شده داشته باشد.';
    if (factoryPack.measurement && carton.measurement && BigInt(carton.measurement.grossGrams) < BigInt(carton.units / factoryPack.units) * BigInt(factoryPack.measurement.grossGrams)) return 'وزن ناخالص کارتن از وزن بسته‌های کامل داخل آن کمتر است.';
  }
  let handling: VariantPackingUpdate['handling'] = null;
  if (fields.handlingKnown) {
    if (!fields.orientation || !fields.stacking || !fields.mixing || (fields.mixing === 'SAME_GROUP' && !/^[A-Za-z0-9._:-]{1,128}$/u.test(fields.group.trim()))) return 'جهت، چیدمان و روش ترکیب را کامل مشخص کنید؛ گروه سازگاری برای ترکیب گروهی لازم است.';
    handling = { orientation: fields.orientation, stacking: fields.stacking, mixing: fields.mixing, compatibilityGroup: fields.mixing === 'SAME_GROUP' ? fields.group.trim() : null };
  }
  if (verify) {
    const net = variant.weightGrams;
    if (variant.logistics?.measurementStatus !== 'VERIFIED' || !variant.logistics.measuredAt || !Number.isFinite(Date.parse(variant.logistics.measuredAt)) || typeof net !== 'number' || !Number.isInteger(net) || net <= 0 || !handling) return 'برای تأیید، اندازه‌گیری خالص فعلی SKU باید تأیید شده و اطلاعات چیدمان کامل باشد.';
    if (variant.logistics.shippingClass === 'FRAGILE' && handling.mixing !== 'DEDICATED') return 'کالای شکننده باید بسته‌بندی اختصاصی داشته باشد.';
    for (const pkg of [factoryPack, carton]) {
      if (pkg?.measurement && BigInt(pkg.measurement.grossGrams) < BigInt(pkg.units) * BigInt(net)) return 'وزن ناخالص بسته از مجموع وزن خالص کالا کمتر است.';
    }
  }
  return { factoryPack, carton, handling, verify };
}
