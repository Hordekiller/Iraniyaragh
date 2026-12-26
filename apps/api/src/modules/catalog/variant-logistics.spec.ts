import { describe, expect, it } from 'vitest';
import { logisticsUpdate, logisticsView, touchesLogistics } from './variant-logistics';

const now = new Date('2026-12-22T18:00:00Z');
const measured = { weightGrams: 250, lengthMm: 207, widthMm: 80, heightMm: 40, shippingClass: 'LONG' as const };

describe('variant logistics measurements', () => {
  it('accepts explicit complete evidence and uses server measurement time', () => {
    expect(logisticsUpdate({ ...measured, verifyLogistics: true }, now)).toEqual({
      lengthMm: 207, widthMm: 80, heightMm: 40, shippingClass: 'LONG', logisticsMeasuredAt: now,
    });
    expect(logisticsView({ ...measured, logisticsMeasuredAt: now })).toMatchObject({
      lengthMm: 207, measurementStatus: 'VERIFIED', measuredAt: now.toISOString(),
    });
  });
  it('permits incomplete unknown fields without claiming verification', () => {
    expect(logisticsUpdate({ lengthMm: null, shippingClass: null }, now)).toEqual({ lengthMm: null, shippingClass: null });
    expect(logisticsUpdate({ lengthMm: null }, now, { lengthMm: null, lengthCm: 21 })).toEqual({ lengthMm: null, lengthCm: null });
    expect(logisticsUpdate({ lengthMm: null }, now, { lengthMm: 210, lengthCm: 21 })).toEqual({ lengthMm: null });
    expect(logisticsUpdate({ verifyLogistics: false }, now)).toEqual({ logisticsMeasuredAt: null });
    expect(logisticsView({ lengthCm: 21, widthCm: 0, heightCm: 214748365, weightGrams: 250, logisticsMeasuredAt: null })).toEqual({
      lengthMm: 210, widthMm: null, heightMm: null, shippingClass: null, measurementStatus: 'UNVERIFIED', measuredAt: null,
    });
  });
  it.each([0, -1, 0.1, NaN, Infinity, 2147483648])('rejects invalid exact measurements (%s)', lengthMm => {
    expect(() => logisticsUpdate({ lengthMm }, now)).toThrow();
  });
  it.each(['weightGrams', 'lengthMm', 'widthMm', 'heightMm', 'shippingClass'] as const)('rejects incomplete attestation (%s)', field => {
    expect(() => logisticsUpdate({ ...measured, [field]: null, verifyLogistics: true }, now)).toThrow();
  });
  it('rejects mixed representations and legacy-only verification', () => {
    expect(() => logisticsUpdate({ lengthCm: 20, widthMm: 80 }, now)).toThrow();
    expect(() => logisticsUpdate({ ...measured, lengthCm: 20, verifyLogistics: true }, now)).toThrow();
  });
  it('never promotes an unverified legacy representation or incomplete persisted evidence', () => {
    expect(logisticsView({ lengthCm: 20, weightGrams: 250, logisticsMeasuredAt: now })?.measurementStatus).toBe('UNVERIFIED');
    expect(logisticsView({ ...measured, weightGrams: 0, logisticsMeasuredAt: now })?.measurementStatus).toBe('UNVERIFIED');
    expect(logisticsView({ ...measured, logisticsMeasuredAt: null })?.measurementStatus).toBe('UNVERIFIED');
  });
  it('distinguishes unrelated updates and legacy writes', () => {
    expect(touchesLogistics({})).toBe(false);
    expect(touchesLogistics({ lengthCm: null })).toBe(true);
    expect(touchesLogistics({ verifyLogistics: false })).toBe(true);
  });
});
