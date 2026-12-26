import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { VariantPackingUpdate } from '@iranyaragh/contracts';
import { packingEvidenceUpdate, packingEvidenceView, type PackingRow } from './variant-packing-evidence';
import { ProductVariantUpdateDto } from './catalog.dto';

const measured = new Date('2026-12-21T18:00:00Z');
const now = new Date('2026-12-22T18:00:00Z');
const current: PackingRow = {
  inventoryUnit: 'PIECE', weightGrams: 250, lengthMm: 200, widthMm: 80, heightMm: 40,
  shippingClass: 'LONG', logisticsMeasuredAt: measured, packingMeasuredAt: null,
};
const complete: VariantPackingUpdate = {
  factoryPack: { units: 2, measurement: { grossGrams: 600, lengthMm: 210, widthMm: 170, heightMm: 50 } },
  carton: { units: 6, containsFactoryPacks: true, measurement: { grossGrams: 1900, lengthMm: 630, widthMm: 170, heightMm: 50 } },
  handling: { orientation: 'FIXED', stacking: 'SINGLE_LAYER_ONLY', mixing: 'SAME_GROUP', compatibilityGroup: 'hardware' },
  verify: true,
};

describe('SKU factory packaging evidence', () => {
  it('records and projects explicitly measured packaging evidence and handling', () => {
    const data = packingEvidenceUpdate(complete, current, now, false);
    expect(data).toMatchObject({
      factoryPackUnits: 2, factoryPackGrossGrams: 600, factoryPackLengthMm: 210,
      cartonUnits: 6, cartonContainsFactoryPacks: true, cartonGrossGrams: 1900,
      packingOrientation: 'FIXED', packingMixing: 'SAME_GROUP', packingCompatibilityGroup: 'hardware',
      packingMeasuredAt: now,
    });
    expect(packingEvidenceView({ ...current, ...data })).toEqual({
      factoryPack: complete.factoryPack, carton: complete.carton, handling: complete.handling,
      measurementStatus: 'VERIFIED', measuredAt: now.toISOString(),
    });
  });
  it('preserves no-op and unknown groups without guessing defaults', () => {
    expect(packingEvidenceUpdate(undefined, current, now, false)).toEqual({});
    const blank: VariantPackingUpdate = { factoryPack: null, carton: null, handling: null, verify: false };
    const data = packingEvidenceUpdate(blank, current, now, false);
    expect(packingEvidenceView({ ...current, ...data })).toEqual({
      factoryPack: null, carton: null, handling: null, measurementStatus: 'UNVERIFIED', measuredAt: null,
    });
    const quantityOnly = { ...complete, factoryPack: { units: 2, measurement: null }, carton: null };
    expect(packingEvidenceView({ ...current, ...packingEvidenceUpdate(quantityOnly, current, now, false) })).toMatchObject({
      factoryPack: { units: 2, measurement: null }, carton: null, measurementStatus: 'VERIFIED',
    });
  });
  it('requires explicit complete positive group evidence and rejects missing values', () => {
    const bad = { ...complete, factoryPack: { units: 2, measurement: { grossGrams: 600, lengthMm: 210, widthMm: 170 } } } as VariantPackingUpdate;
    expect(() => packingEvidenceUpdate(bad, current, now, false)).toThrow();
    const missing = { ...complete, factoryPack: { units: 2 } } as VariantPackingUpdate;
    expect(() => packingEvidenceUpdate(missing, current, now, false)).toThrow();
    for (const units of [0, -1, 0.1, NaN, Infinity, 2147483648]) {
      expect(() => packingEvidenceUpdate({ ...complete, factoryPack: { ...complete.factoryPack!, units } }, current, now, false)).toThrow();
    }
  });
  it('only enforces multiples when carton nesting is explicitly asserted', () => {
    const oddCarton = { units: 5, measurement: { grossGrams: 1400, lengthMm: 500, widthMm: 100, heightMm: 100 } };
    expect(() => packingEvidenceUpdate({ ...complete, carton: { ...oddCarton, containsFactoryPacks: true } }, current, now, false)).toThrow();
    for (const containsFactoryPacks of [false, null]) {
      const data = packingEvidenceUpdate({ ...complete, carton: { ...oddCarton, containsFactoryPacks } }, current, now, false);
      expect(data.cartonUnits).toBe(5);
      expect(data.cartonContainsFactoryPacks).toBe(containsFactoryPacks);
    }
    expect(() => packingEvidenceUpdate({ ...complete, factoryPack: null }, current, now, false)).toThrow();
  });
  it('rejects underweight verified package content and nested carton gross below whole measured pack mass', () => {
    expect(() => packingEvidenceUpdate({ ...complete, factoryPack: { ...complete.factoryPack!,
      measurement: { ...complete.factoryPack!.measurement!, grossGrams: 499 } } }, current, now, false)).toThrow();
    expect(() => packingEvidenceUpdate({ ...complete, carton: { ...complete.carton!,
      measurement: { ...complete.carton!.measurement!, grossGrams: 1799 } } }, current, now, false)).toThrow();
  });
  it('requires explicit separately verified unit measurements, PIECE units and handling for attestation', () => {
    expect(() => packingEvidenceUpdate(complete, { ...current, inventoryUnit: 'MM' }, now, false)).toThrow();
    expect(() => packingEvidenceUpdate(complete, { ...current, inventoryUnit: 'MM2' }, now, false)).toThrow();
    expect(() => packingEvidenceUpdate(complete, { ...current, logisticsMeasuredAt: null }, now, false)).toThrow();
    expect(() => packingEvidenceUpdate(complete, current, now, true)).toThrow();
    expect(() => packingEvidenceUpdate({ ...complete, handling: null }, current, now, false)).toThrow();
    expect(() => packingEvidenceUpdate({ ...complete, handling: { ...complete.handling!, mixing: 'DEDICATED' } }, current, now, false)).toThrow();
    expect(() => packingEvidenceUpdate(complete, { ...current, shippingClass: 'FRAGILE' }, now, false)).toThrow();
    expect(packingEvidenceUpdate({ ...complete, handling: { ...complete.handling!, mixing: 'DEDICATED', compatibilityGroup: null } },
      { ...current, shippingClass: 'FRAGILE' }, now, false)).toMatchObject({ packingMixing: 'DEDICATED' });
  });
  it('never promotes an invalidated base or non-PIECE row to verified state', () => {
    const row = { ...current, ...packingEvidenceUpdate(complete, current, now, false) };
    expect(packingEvidenceView({ ...row, logisticsMeasuredAt: null })?.measurementStatus).toBe('UNVERIFIED');
    expect(packingEvidenceView({ ...row, inventoryUnit: 'MM' })?.measurementStatus).toBe('UNVERIFIED');
    expect(packingEvidenceView({ ...row, packingMeasuredAt: null })?.measurementStatus).toBe('UNVERIFIED');
  });
  it('validates explicit nested groups at the real request DTO boundary', () => {
    expect(validateSync(plainToInstance(ProductVariantUpdateDto, { expectedVersion: 1, packing: complete }))).toEqual([]);
    expect(validateSync(plainToInstance(ProductVariantUpdateDto, {
      expectedVersion: 1, packing: { factoryPack: null, carton: null, handling: null, verify: false },
    }))).toEqual([]);
    expect(validateSync(plainToInstance(ProductVariantUpdateDto, { expectedVersion: 1, packing: { verify: false } })).length).toBeGreaterThan(0);
    expect(validateSync(plainToInstance(ProductVariantUpdateDto, { expectedVersion: 1, packing: { ...complete,
      carton: { units: 3, measurement: null } } })).length).toBeGreaterThan(0);
  });
});
