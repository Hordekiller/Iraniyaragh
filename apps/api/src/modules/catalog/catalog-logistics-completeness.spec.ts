import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AdminProductListQueryDto, ProductListQueryDto } from './catalog.dto';
import { missingVariantEvidence } from './catalog-logistics-completeness';
const ref = 'LOGISTICS_TIMESTAMP' as unknown as Prisma.ProductVariantFieldRefs['logisticsMeasuredAt'];
describe('staff logistics evidence predicates', () => {
  it('only accepts the filter through staff-specific DTO', () => {
    const validate = (dto: object) => validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(validate(plainToInstance(AdminProductListQueryDto, { logisticsCompleteness: 'MISSING_EITHER', page: '2' }))).toEqual([]);
    expect(validate(plainToInstance(AdminProductListQueryDto, { logisticsCompleteness: 'wrong' }))).not.toHaveLength(0);
    expect(validate(plainToInstance(ProductListQueryDto, { logisticsCompleteness: 'MISSING_PACKING' }))).not.toHaveLength(0);
  });
  it('requires canonical current evidence and explicit positive non-null numeric fields only', () => {
    const logistics = missingVariantEvidence('MISSING_LOGISTICS', ref);
    expect(logistics).toEqual({ isActive: true, status: 'ACTIVE', AND: [{ OR: [ { logisticsMeasuredAt: null }, { shippingClass: null }, { weightGrams: null }, { weightGrams: { lte: 0 } }, { lengthMm: null }, { lengthMm: { lte: 0 } }, { widthMm: null }, { widthMm: { lte: 0 } }, { heightMm: null }, { heightMm: { lte: 0 } } ] }] });
    expect(JSON.stringify(logistics)).not.toContain('lengthCm');
  });
  it('counts missing packing only for pieces and unions missing evidence without double count', () => {
    const logistics = missingVariantEvidence('MISSING_LOGISTICS', ref);
    const packing = missingVariantEvidence('MISSING_PACKING', ref);
    const combined = missingVariantEvidence('MISSING_EITHER', ref);
    expect(packing.AND).toEqual([expect.objectContaining({ inventoryUnit: 'PIECE', OR: expect.arrayContaining([{ packingMeasuredAt: null }, { packingMeasuredAt: { lt: ref } }]) })]);
    expect(combined).toEqual({ isActive: true, status: 'ACTIVE', AND: [{ OR: [(logistics.AND as Prisma.ProductVariantWhereInput[])[0], (packing.AND as Prisma.ProductVariantWhereInput[])[0]] }] });
  });
});
