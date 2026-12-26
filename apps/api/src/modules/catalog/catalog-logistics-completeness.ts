import type { LogisticsCompletenessFilter } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';

/** Explicit missing predicates (rather than NOT over nullable comparisons). Active SKU scope only. */
export function missingVariantEvidence(filter: LogisticsCompletenessFilter, currentMeasurement: Prisma.ProductVariantFieldRefs['logisticsMeasuredAt']): Prisma.ProductVariantWhereInput {
  const missingLogistics: Prisma.ProductVariantWhereInput = { OR: [
    { logisticsMeasuredAt: null }, { shippingClass: null },
    { weightGrams: null }, { weightGrams: { lte: 0 } },
    { lengthMm: null }, { lengthMm: { lte: 0 } },
    { widthMm: null }, { widthMm: { lte: 0 } },
    { heightMm: null }, { heightMm: { lte: 0 } },
  ] };
  // The DB constraints and trigger enforce complete valid handling and revoke stale attestations.
  // The comparison remains explicit, so a stale timestamp cannot be interpreted as verified.
  const missingPacking: Prisma.ProductVariantWhereInput = { inventoryUnit: 'PIECE', OR: [
    missingLogistics, { packingMeasuredAt: null }, { packingMeasuredAt: { lt: currentMeasurement } },
    { packingOrientation: null }, { packingStacking: null }, { packingMixing: null },
    { packingMixing: 'SAME_GROUP', packingCompatibilityGroup: null },
    { packingMixing: 'DEDICATED', packingCompatibilityGroup: { not: null } },
  ] };
  return { isActive: true, status: 'ACTIVE', AND: [filter === 'MISSING_LOGISTICS' ? missingLogistics : filter === 'MISSING_PACKING' ? missingPacking : { OR: [missingLogistics, missingPacking] }] };
}
