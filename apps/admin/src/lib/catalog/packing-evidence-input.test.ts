import { describe, expect, it } from 'vitest';
import type { ProductVariant, VariantPackingEvidence } from '@iranyaragh/contracts';
import { buildPackingUpdate, packingEditable, packingFields } from './packing-evidence-input';
const variant: ProductVariant = { id: 'v', sku: 'sku', isActive: true, version: 3, inventoryUnit: 'PIECE', salePrice: { amount: '1000', currency: 'IRR' }, createdAt: '2026-01-01', updatedAt: '2026-01-01', weightGrams: 250,
  logistics: { lengthMm: 250, widthMm: 80, heightMm: 40, shippingClass: 'LONG', measurementStatus: 'VERIFIED', measuredAt: '2026-01-01T00:00:00Z' }, packing: { factoryPack: null, carton: null, handling: null, measurementStatus: 'UNVERIFIED', measuredAt: null } };
const evidence: VariantPackingEvidence = { factoryPack: { units: 2, measurement: { grossGrams: 600, lengthMm: 260, widthMm: 165, heightMm: 45 } }, carton: { units: 4, measurement: { grossGrams: 1300, lengthMm: 270, widthMm: 180, heightMm: 95 }, containsFactoryPacks: true }, handling: { orientation: 'UPRIGHT_90', stacking: 'STACKING_ALLOWED', mixing: 'SAME_GROUP', compatibilityGroup: 'hardware' }, measurementStatus: 'UNVERIFIED', measuredAt: null };

describe('factory packing input', () => {
  it('uses null groups, and requires authoritative PIECE, known packing capability and version', () => {
    expect(buildPackingUpdate(packingFields(variant.packing), variant, false)).toEqual({ factoryPack: null, carton: null, handling: null, verify: false });
    for (const row of [{ ...variant, inventoryUnit: undefined }, { ...variant, inventoryUnit: 'MM' }, { ...variant, version: undefined }, { ...variant, version: -1 }, { ...variant, packing: undefined }]) {
      expect(packingEditable(row)).toBe(false); expect(buildPackingUpdate(packingFields(), row, true)).toMatch(/واحد عددی/);
    }
  });
  it('preserves actual values and nested whole-pack relationships exactly', () => {
    expect(buildPackingUpdate(packingFields(evidence), variant, true)).toEqual({ factoryPack: evidence.factoryPack, carton: evidence.carton, handling: evidence.handling, verify: true });
    const fields = packingFields(evidence); fields.contains = 'no';
    expect(buildPackingUpdate(fields, variant, false)).toMatchObject({ carton: { containsFactoryPacks: false } });
    fields.contains = ''; expect(buildPackingUpdate(fields, variant, false)).toMatchObject({ carton: { containsFactoryPacks: null } });
  });
  it.each(['0', '-1', '1.2', '2147483648'])('rejects invalid quantities (%s) and complete measurement errors', value => {
    const fields = packingFields(evidence); fields.factoryPack.units = value;
    expect(buildPackingUpdate(fields, variant, false)).toMatch(/تعداد بسته کارخانه/);
    fields.factoryPack.units = '2'; fields.carton.dimensions.grossGrams = value;
    expect(buildPackingUpdate(fields, variant, false)).toMatch(/وزن ناخالص و هر سه بُعد خارجی/);
  });
  it('rejects nonwhole nesting, absent known factory packs, and underweight measured cartons', () => {
    const fields = packingFields(evidence); fields.carton.units = '3'; expect(buildPackingUpdate(fields, variant, false)).toMatch(/بستهٔ کامل/);
    fields.carton.units = '1'; expect(buildPackingUpdate(fields, variant, false)).toMatch(/بستهٔ کامل/);
    fields.factoryPack.known = false; expect(buildPackingUpdate(fields, variant, false)).toMatch(/بستهٔ کامل/);
    fields.factoryPack.known = true; fields.carton.units = '4'; fields.carton.dimensions.grossGrams = '1100'; expect(buildPackingUpdate(fields, variant, false)).toMatch(/وزن بسته‌های کامل/);
  });
  it('requires every selected handling field, validates group and fragile restrictions', () => {
    const fields = packingFields(evidence); fields.orientation = ''; expect(buildPackingUpdate(fields, variant, true)).toMatch(/جهت، چیدمان/);
    fields.orientation = 'FIXED'; fields.stacking = ''; expect(buildPackingUpdate(fields, variant, false)).toMatch(/جهت، چیدمان/);
    fields.stacking = 'STACKING_ALLOWED'; fields.mixing = ''; expect(buildPackingUpdate(fields, variant, false)).toMatch(/جهت، چیدمان/);
    fields.mixing = 'SAME_GROUP'; fields.group = 'نامعتبر'; expect(buildPackingUpdate(fields, variant, false)).toMatch(/گروه سازگاری/);
    fields.group = 'hardware'; const fragile = { ...variant, logistics: { ...variant.logistics!, shippingClass: 'FRAGILE' as const } }; expect(buildPackingUpdate(fields, fragile, true)).toMatch(/شکننده/);
    fields.mixing = 'DEDICATED'; expect(buildPackingUpdate(fields, fragile, true)).toMatchObject({ handling: { compatibilityGroup: null } });
  });
  it('requires verified net measurement, date, handling and validates actual mass', () => {
    const fields = packingFields(evidence);
    expect(buildPackingUpdate(fields, { ...variant, logistics: undefined }, true)).toMatch(/اندازه‌گیری خالص/);
    expect(buildPackingUpdate(fields, { ...variant, logistics: { ...variant.logistics!, measuredAt: 'invalid' } }, true)).toMatch(/اندازه‌گیری خالص/);
    expect(buildPackingUpdate(fields, { ...variant, weightGrams: undefined }, true)).toMatch(/اندازه‌گیری خالص/);
    expect(buildPackingUpdate(fields, { ...variant, weightGrams: 0 }, true)).toMatch(/اندازه‌گیری خالص/);
    fields.handlingKnown = false; expect(buildPackingUpdate(fields, variant, true)).toMatch(/چیدمان کامل/);
    fields.handlingKnown = true; fields.contains = 'no'; fields.factoryPack.dimensions.grossGrams = '499'; expect(buildPackingUpdate(fields, variant, true)).toMatch(/مجموع وزن خالص/);
  });
});
