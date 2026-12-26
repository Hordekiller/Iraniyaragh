import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import type { PrismaService } from '../src/database/prisma.service';
import { canonicalizeSku, EMPTY_AXIS_SIGNATURE } from '../src/modules/catalog/variant-identifiers';
import { ShippingTariffDraftService } from '../src/modules/orders/shipping-tariff-draft.service';
import { ShippingTariffReviewService } from '../src/modules/orders/shipping-tariff-review.service';
import { AuditLogService } from '../src/modules/audit/audit-log.service';
import { normalizeCheckoutAddress } from '../src/modules/orders/checkout-address';
export const sourceUrl = 'https://synthetic-fixture.example.test/geography';
const geographySnapshot = [{ id: 'province-a', code: 'A', name: 'A', cities: [
  { id: 'origin-a', name: 'Origin' }, { id: 'destination-a', name: 'Local' },
] }];

export async function seedShippingDynamicFixture(prisma: PrismaService) {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 20);
  const methodCode = 'dynamic-fixture-' + suffix;
  const now = new Date();
  const measuredAt = new Date(now.getTime() - 60_000);
  const tariffEnd = new Date(now.getTime() + 10 * 60_000);
  const data = await prisma.$transaction(async tx => {
    const user = await tx.user.create({ data: {
      email: suffix + '@example.test', status: 'ACTIVE', isEmailVerified: true, emailVerifiedAt: now, createdAt: measuredAt,
    } });
    const customer = await tx.customer.create({ data: { userId: user.id, mobile: '+989121234567' } });
    const product = await tx.product.create({ data: { name: 'Synthetic test fixture', slug: 'dynamic-test-' + suffix, status: 'ACTIVE' } });
    const variant = await tx.productVariant.create({ data: {
      productId: product.id, sku: 'SHIP-' + suffix, skuKey: canonicalizeSku('SHIP-' + suffix), combinationSignature: EMPTY_AXIS_SIGNATURE,
      salePrice: 2000n, status: 'ACTIVE', isActive: true, inventoryUnit: 'PIECE',
      weightGrams: 250, lengthMm: 70, widthMm: 40, heightMm: 30, shippingClass: 'STANDARD', logisticsMeasuredAt: measuredAt,
      packingOrientation: 'FIXED', packingStacking: 'SINGLE_LAYER_ONLY', packingMixing: 'SAME_GROUP',
      packingCompatibilityGroup: 'synthetic-group', packingMeasuredAt: measuredAt,
    } });
    const cart = await tx.cart.create({ data: { customerId: customer.id } });
    const item = await tx.cartItem.create({ data: { cartId: cart.id, variantId: variant.id, quantity: 2 } });
    const method = await tx.shippingMethod.create({ data: {
      code: methodCode, title: 'Synthetic manual method fixture', amount: 9999n, policyRevision: 'test-method-v1', isActive: true,
    } });
    const otherMethod = await tx.shippingMethod.create({ data: {
      code: 'fixed-alternative-' + suffix, title: 'Synthetic legacy fixed method', amount: 1234n, policyRevision: 'fixed-fixture-v1', isActive: true,
    } });
    const promotion = await tx.promotion.create({ data: {
      name: 'Synthetic free shipping', kind: 'FREE_SHIPPING', mode: 'AUTOMATIC', isActive: true,
      customerId: customer.id, shippingMethodCode: method.code, minOrder: 1n, createdById: user.id,
    } });
    // Synthetic classification is intentionally explicit; no inference about
    // the actual store's products or any real carrier.
    const restrictedProduct = await tx.product.create({ data: { name: 'Synthetic restricted liquid fixture',
      slug: 'restricted-test-' + suffix, status: 'ACTIVE' } });
    const restrictedVariant = await tx.productVariant.create({ data: {
      productId: restrictedProduct.id, sku: 'RESTRICTED-' + suffix, skuKey: canonicalizeSku('RESTRICTED-' + suffix),
      combinationSignature: EMPTY_AXIS_SIGNATURE, salePrice: 1000n, status: 'ACTIVE', isActive: true, inventoryUnit: 'PIECE',
      weightGrams: 250, lengthMm: 70, widthMm: 40, heightMm: 30, shippingClass: 'RESTRICTED', logisticsMeasuredAt: measuredAt,
      packingOrientation: 'FIXED', packingStacking: 'SINGLE_LAYER_ONLY', packingMixing: 'SAME_GROUP',
      packingCompatibilityGroup: 'synthetic-group', packingMeasuredAt: measuredAt,
    } });
    const latest = await tx.deliveryGeographyRevision.findFirst({ orderBy: { version: 'desc' } });
    const geography = await tx.deliveryGeographyRevision.create({ data: {
      version: (latest?.version ?? 0) + 1, sourceUrl, provinces: geographySnapshot,
    } });
    const [hash] = await tx.$queryRaw<{ digest: string }[]>`
      SELECT encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS digest
      FROM "DeliveryGeographyRevision" WHERE "version"=${geography.version}`;
    const pkg = await tx.shippingPackageRevision.create({ data: {
      code: 'synthetic-box-' + suffix, revision: 1, status: 'APPROVED', title: 'Synthetic measured box', actorId: user.id,
      requestId: 'test-package', reason: 'Synthetic test fixture', measuredAt, emptyWeightGrams: 100,
      innerLengthMm: 200, innerWidthMm: 150, innerHeightMm: 100, outerLengthMm: 220, outerWidthMm: 170, outerHeightMm: 120,
      maxGrossWeightGrams: 2000, allowedClasses: ['STANDARD'], protectsFragile: false, costRial: 500n,
    } });
    await tx.shippingPackageCommand.create({ data: { actorId: user.id, revisionId: pkg.id, keyHash: 'a'.repeat(64),
      payloadHash: 'b'.repeat(64), costEvidenceReference: 'synthetic-cost-evidence' } });
    const reviewer = await tx.user.create({ data: { email: 'reviewer-' + suffix + '@example.test', status: 'ACTIVE' } });
    const address = normalizeCheckoutAddress({ provinceCode: 'A', city: 'Local',
      address: 'Synthetic address', recipient: 'Synthetic recipient', mobile: '09121234567', postalCode: '1234567890',
      destination: { version: geography.version, provinceId: 'province-a', cityId: 'destination-a' } } satisfies CheckoutAddress);
    return { user, customer, cart, item, product, variant, method, otherMethod, promotion, restrictedVariant, pkg, geography, address, reviewer, hash: hash.digest };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  const audit = new AuditLogService(prisma);
  const draft = await new ShippingTariffDraftService(prisma, audit).draft({
    methodCode: data.method.code, packageCode: data.pkg.code, originProvinceId: 'province-a', originCityId: 'origin-a',
    expectedRevision: null, expectedMethodPolicyRevision: data.method.policyRevision, expectedPackageRevisionId: data.pkg.id,
    expectedGeographyVersion: data.geography.version, expectedGeographySnapshotSha256: data.hash,
    startsAt: measuredAt.toISOString(), endsAt: tariffEnd.toISOString(), sourceReference: 'synthetic-source',
    allowedClasses: ['STANDARD'], maxOuterLengthMm: 500, maxOuterWidthMm: 500, maxOuterHeightMm: 500,
    maxGrossWeightGrams: '2000', minChargeableWeightGrams: '1', maxChargeableWeightGrams: '3000', maxQuoteAmountRial: '10000',
    ratingBasis: 'MAX_ACTUAL_VOLUMETRIC', volumetricDivisorCm3PerKg: 5000, billingIncrementGrams: 100,
    zones: [{ code: 'local', formula: 'TIER_TOTAL', baseRateRial: null, destinations: [{ provinceId: 'province-a', cityId: 'destination-a' }],
      tiers: [{ upperInclusiveGrams: '3000', rateRial: '2000' }] }],
    charges: [{ key: 'PACKAGING', treatment: 'SEPARATE', amountRial: '500', approvalReference: 'synthetic-packaging-fee' }], reason: 'Synthetic draft',
  }, { actorId: data.user.id, requestId: 'synthetic-draft', idempotencyKey: 'synthetic-draft-' + suffix });
  const draftId = draft.data.tariff.id;
  const [digest] = await prisma.$queryRaw<{ sha256: string }[]>`SELECT shipping_tariff_review_evidence_hash(${draftId}) AS sha256`;
  const authorityExpiresAt = new Date(now.getTime() + 8 * 60_000);
  const commercialPolicyRevision = 'synthetic-commercial-v1';
  const reviewed = await new ShippingTariffReviewService(prisma, audit, { enabled: true, revision: commercialPolicyRevision,
    maxQuoteAmountRial: 10000n, maxGrossWeightGrams: 2000n, maxChargeableWeightGrams: 3000n, maxOuterDimensionMm: 500,
    maxValidityDays: 1, authorities: [{ sourceRevisionId: draftId, decision: 'APPROVED', reviewEvidenceSha256: digest.sha256,
      authorityReference: 'synthetic-approval', authorityExpiresAt: authorityExpiresAt.toISOString() }] }).review(draftId, {
    expectedRevision: 1, expectedReviewEvidenceSha256: digest.sha256, decision: 'APPROVED', reason: 'Synthetic independent review',
  }, { actorId: data.reviewer.id, requestId: 'synthetic-review', idempotencyKey: 'synthetic-review-' + suffix });
  const tariff = await prisma.shippingTariffRevision.findUniqueOrThrow({ where: { id: reviewed.data.tariff.id } });
  return { ...data, tariff, commercialPolicyRevision, authorityExpiresAt };
}
