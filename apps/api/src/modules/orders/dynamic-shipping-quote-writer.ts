/**
 * Internal candidate writer for a future versioned checkout. Never mount this
 * directly on v1 or return its raw quote to a client. A V2 route must furnish
 * the approved customer notice and maintain the acknowledgement contract.
 * The existing v1 consumer explicitly rejects DYNAMIC rows. No orders,
 * shipments, provider calls, reservations, payments or invoices are made here.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import type { PrismaService } from '../../database/prisma.service';
import { checkoutAddressHash, normalizeCheckoutAddress } from './checkout-address';
import { verifyDeliveryDestination } from './delivery-geography.service';
import { cartInclude, pricingLines, type PricedCartRow } from './cart-view';
import { promotionsService } from '../promotions/promotions.service';
import { calculateDynamicManualRate, readDynamicShippingConfig, type DynamicRateCandidate } from './manual-dynamic-shipping-rate';
import { fingerprintShippingQuoteEvidence, type ShippingQuoteEvidence } from './shipping-quote-evidence';

const unavailable = () => new ConflictException({ code: 'SHIPPING_UNAVAILABLE', message: 'The dynamic shipping estimate could not be confirmed.' });
const changed = () => new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED', message: 'Shipping quote is expired or no longer valid.' });
const PRICE_POLICY = 'catalog-sale-price-v1';

function supportsCandidate(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, 'quoteContractVersion') && Object.hasOwn(value, 'noticeFormatVersion') &&
    (value as { quoteContractVersion: unknown }).quoteContractVersion === 2 &&
    (value as { noticeFormatVersion: unknown }).noticeFormatVersion === 1;
}

async function currentEvidence(tx: Prisma.TransactionClient, customerId: string, cart: PricedCartRow & { couponIntent: { code: string } | null },
  address: CheckoutAddress, now: Date, configuration: Extract<ReturnType<typeof readDynamicShippingConfig>, { state: 'ON' }>) {
  await verifyDeliveryDestination(tx, address);
  if (!address.destination) throw unavailable();
  const method = await tx.shippingMethod.findUnique({ where: { code: configuration.methodCode } });
  if (!method?.isActive) throw unavailable();
  const selected = await calculateDynamicManualRate(tx, configuration, method, cart, address, now);
  if (!selected.ok) throw unavailable();
  const { candidate } = selected;
  const priced = await promotionsService.price(tx, {
    customerId, lines: pricingLines(cart), shipping: candidate.rate.amountRials, shippingMethodCode: method.code,
    destination: address.destination, couponCode: cart.couponIntent?.code ?? null, now,
  });
  function charges(rate: DynamicRateCandidate['rate']) {
    return [{ key: 'CARRIER_RATE', amountRials: rate.breakdown.carrierRateRials },
      ...rate.breakdown.separateCharges.map(c => ({ key: c.key, amountRials: c.amountRials }))]
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  }
  const applied = priced.result.applied;
  const promotions = await tx.promotion.findMany({ where: { id: { in: applied.map(rule => rule.promotionId) } }, select: { id: true, version: true } });
  const versions = new Map(promotions.map(p => [p.id, p.version]));
  if (applied.length !== versions.size || applied.some(rule => !versions.has(rule.promotionId))) throw unavailable();
  const subtotal = cart.items.reduce((sum, item) => sum + BigInt(item.quantity) * item.variant.salePrice, 0n);
  if (subtotal !== priced.subtotal) throw unavailable();
  const evidence: ShippingQuoteEvidence = {
    customerId, cartId: cart.id, cartVersion: cart.version, addressHash: checkoutAddressHash(address), methodCode: method.code,
    revisions: { methodPolicy: method.policyRevision, tariff: candidate.tariff.id, packaging: candidate.tariff.packageRevisionId, carrier: 'manual-shipping-rate-v1', pricing: PRICE_POLICY },
    geography: { revision: candidate.geography.version, snapshotSha256: candidate.geography.sha256, origin: configuration.origin,
      destination: { provinceId: address.destination.provinceId, cityId: address.destination.cityId } },
    skuLines: cart.items.map(({ variant, quantity }) => ({
      variantId: variant.id, sku: variant.sku, variantVersion: variant.version, quantity, unitPriceRials: variant.salePrice,
      measurementStatus: 'VERIFIED', measuredAt: variant.logisticsMeasuredAt!, unitWeightGrams: BigInt(variant.weightGrams!),
      dimensions: { lengthMm: variant.lengthMm!, widthMm: variant.widthMm!, heightMm: variant.heightMm! }, shippingClass: 'STANDARD',
    })),
    parcel: { count: 1, packageCode: candidate.parcel.packageCode, outer: candidate.parcel.outer, tareGrams: candidate.parcel.tareGrams,
      actualGrams: candidate.weight.actualGrams, volumetricGrams: candidate.weight.volumetricGrams, chargeableGrams: candidate.weight.chargeableGrams, classes: ['STANDARD'] },
    rate: { kind: 'MANUAL', tariffStartsAt: candidate.tariff.startsAt, tariffEndsAt: candidate.rate.evidence.validUntil },
    financial: { subtotalRials: subtotal, maxShippingRials: candidate.rate.evidence.maxQuoteAmountRials, grossShippingRials: candidate.rate.amountRials,
      itemDiscountRials: priced.result.itemDiscount, shippingDiscountRials: priced.result.shippingDiscount, totalDiscountRials: priced.result.totalDiscount,
      netShippingRials: candidate.rate.amountRials - priced.result.shippingDiscount,
      grandTotalRials: subtotal + candidate.rate.amountRials - priced.result.totalDiscount,
      charges: charges(candidate.rate), promotions: applied.map(rule => ({
        promotionId: rule.promotionId, promotionVersion: versions.get(rule.promotionId)!, couponId: rule.couponId, tradeOnly: !!rule.tradeOnly,
        itemDiscountRials: rule.itemDiscount, shippingDiscountRials: rule.shippingDiscount,
        allocations: rule.allocations.map(a => ({ variantId: a.variantId, amountRials: a.amount })),
      })) },
  };
  return { method, evidence };
}

export async function writeDynamicShippingQuoteCandidate(prisma: PrismaService, input: {
  userId: string; address: CheckoutAddress; capability: unknown;
}) {
  const configuration = readDynamicShippingConfig();
  if (configuration.state !== 'ON' || !supportsCandidate(input.capability)) throw unavailable();
  const address = normalizeCheckoutAddress(input.address);
  if (!address.destination) throw unavailable();
  // Quote and evidence are created atomically. The evidence migration has a
  // deferred completeness constraint, so a partial write cannot commit.
  return prisma.$transaction(tx => writeDynamicShippingQuoteCandidateInTransaction(tx, input), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 2000, timeout: 10000,
  });
}

/** Internal serializable transaction seam for a future versioned quote
 * notice writer. Callers must persist the notice before returning a V2 quote.
 * There is deliberately no public route or production notice policy.
 */
export async function writeDynamicShippingQuoteCandidateInTransaction(tx: Prisma.TransactionClient, input: {
  userId: string; address: CheckoutAddress; capability: unknown;
}) {
  const configuration = readDynamicShippingConfig();
  if (configuration.state !== 'ON' || !supportsCandidate(input.capability)) throw unavailable();
  const address = normalizeCheckoutAddress(input.address);
  if (!address.destination) throw unavailable();
  const now = new Date();
  const customer = await tx.customer.findUnique({ where: { userId: input.userId } });
  if (!customer) throw unavailable();
  const cart = await tx.cart.findUnique({ where: { customerId: customer.id }, include: { ...cartInclude(), couponIntent: true } });
  if (!cart || cart.items.length === 0) throw unavailable();
  const { method, evidence } = await currentEvidence(tx, customer.id, cart, address, now, configuration);
  const fingerprint = fingerprintShippingQuoteEvidence(evidence, now, now);
  if (!fingerprint.ok) throw unavailable();
  await tx.shippingQuote.deleteMany({ where: { customerId: customer.id, consumedAt: null, expiresAt: { lte: now } } });
  const quote = await tx.shippingQuote.create({
    data: { customerId: customer.id, cartId: cart.id, cartVersion: cart.version, shippingMethodId: method.id,
      methodCode: method.code, methodTitle: method.title, addressHash: evidence.addressHash,
      subtotal: evidence.financial.subtotalRials, amount: evidence.financial.grossShippingRials,
      promotionDiscount: evidence.financial.totalDiscountRials, shippingDiscount: evidence.financial.shippingDiscountRials,
      pricePolicyRevision: evidence.revisions.pricing, policyRevision: evidence.revisions.methodPolicy,
      expiresAt: fingerprint.expiresAt, createdAt: now, mode: 'DYNAMIC' },
  });
  await tx.shippingQuoteEvidence.create({ data: { quoteId: quote.id, fingerprintVersion: 1, fingerprint: fingerprint.fingerprint,
    issuedAt: now, expiresAt: fingerprint.expiresAt, tariffRevision: evidence.revisions.tariff,
    packagingRevision: evidence.revisions.packaging, carrierPolicyRevision: evidence.revisions.carrier,
    geographyRevision: evidence.geography.revision, originProvinceId: evidence.geography.origin.provinceId,
    originCityId: evidence.geography.origin.cityId, destinationProvinceId: evidence.geography.destination.provinceId,
    destinationCityId: evidence.geography.destination.cityId, rateKind: 'MANUAL',
    tariffStartsAt: evidence.rate.tariffStartsAt, tariffEndsAt: evidence.rate.tariffEndsAt,
    packageCode: evidence.parcel.packageCode, outerLengthMm: evidence.parcel.outer.lengthMm,
    outerWidthMm: evidence.parcel.outer.widthMm, outerHeightMm: evidence.parcel.outer.heightMm,
    tareGrams: evidence.parcel.tareGrams, actualGrams: evidence.parcel.actualGrams,
    volumetricGrams: evidence.parcel.volumetricGrams, chargeableGrams: evidence.parcel.chargeableGrams,
    shippingClasses: [...evidence.parcel.classes], maxShippingRials: evidence.financial.maxShippingRials,
    costBreakdown: evidence.financial.charges.map(c => ({ key: c.key, amountRials: c.amountRials.toString() })) },
  });
  return quote;
}

/** Future V2 consumer must call this inside the same serializable transaction
 * that consumes an acknowledged quote and links its order evidence. This
 * validates only, never authorizes later extra charges or creates an order.
 */
export async function revalidateDynamicShippingQuoteCandidate(tx: Prisma.TransactionClient, input: {
  quoteId: string; customerId: string; address: CheckoutAddress; now: Date; capability: unknown;
}) {
  const configuration = readDynamicShippingConfig();
  if (configuration.state !== 'ON' || !supportsCandidate(input.capability) || !input.address.destination) throw changed();
  const address = normalizeCheckoutAddress(input.address);
  const quote = await tx.shippingQuote.findUnique({ where: { id: input.quoteId }, include: { shippingMethod: true, evidence: true } });
  if (!quote?.evidence || quote.mode !== 'DYNAMIC' || quote.customerId !== input.customerId ||
      quote.consumedAt !== null ||
      quote.orderId !== null || quote.expiresAt <= input.now || quote.methodCode !== configuration.methodCode ||
      quote.addressHash !== checkoutAddressHash(address) || quote.evidence.orderId !== null) throw changed();
  const cart = await tx.cart.findUnique({ where: { customerId: input.customerId }, include: { ...cartInclude(), couponIntent: true } });
  if (!cart || quote.cartId !== cart.id || quote.cartVersion !== cart.version || !cart.items.length) throw changed();
  const { method, evidence } = await currentEvidence(tx, input.customerId, cart, address, input.now, configuration).catch(error => {
    if (error instanceof ConflictException) throw changed();
    throw error;
  });
  const fingerprint = fingerprintShippingQuoteEvidence(evidence, quote.evidence.issuedAt, input.now);
  if (!fingerprint.ok || quote.evidence.fingerprintVersion !== 1 || fingerprint.fingerprint !== quote.evidence.fingerprint ||
      fingerprint.expiresAt.getTime() !== quote.expiresAt.getTime() || method.id !== quote.shippingMethodId ||
      method.title !== quote.methodTitle || method.code !== quote.methodCode || method.policyRevision !== quote.policyRevision ||
      evidence.revisions.pricing !== quote.pricePolicyRevision || quote.evidence.quoteId !== quote.id ||
      quote.evidence.expiresAt.getTime() !== fingerprint.expiresAt.getTime() ||
      evidence.revisions.tariff !== quote.evidence.tariffRevision ||
      evidence.revisions.carrier !== quote.evidence.carrierPolicyRevision || quote.evidence.rateKind !== 'MANUAL' ||
      quote.evidence.geographyRevision !== evidence.geography.revision || quote.evidence.originProvinceId !== evidence.geography.origin.provinceId ||
      quote.evidence.originCityId !== evidence.geography.origin.cityId || quote.evidence.destinationProvinceId !== evidence.geography.destination.provinceId ||
      quote.evidence.destinationCityId !== evidence.geography.destination.cityId ||
      quote.evidence.tariffStartsAt.getTime() !== evidence.rate.tariffStartsAt.getTime() ||
      quote.evidence.tariffEndsAt.getTime() !== evidence.rate.tariffEndsAt.getTime() ||
      quote.evidence.packageCode !== evidence.parcel.packageCode || quote.evidence.outerLengthMm !== evidence.parcel.outer.lengthMm ||
      quote.evidence.outerWidthMm !== evidence.parcel.outer.widthMm || quote.evidence.outerHeightMm !== evidence.parcel.outer.heightMm ||
      quote.evidence.tareGrams !== evidence.parcel.tareGrams || quote.evidence.actualGrams !== evidence.parcel.actualGrams ||
      quote.evidence.volumetricGrams !== evidence.parcel.volumetricGrams || quote.evidence.chargeableGrams !== evidence.parcel.chargeableGrams ||
      quote.evidence.shippingClasses.length !== 1 || quote.evidence.shippingClasses[0] !== 'STANDARD' ||
      quote.evidence.maxShippingRials !== evidence.financial.maxShippingRials ||
      !Array.isArray(quote.evidence.costBreakdown) || quote.evidence.costBreakdown.length !== evidence.financial.charges.length ||
      quote.evidence.costBreakdown.some((entry, i) => !entry || typeof entry !== 'object' || Array.isArray(entry) ||
        entry.key !== evidence.financial.charges[i].key || entry.amountRials !== evidence.financial.charges[i].amountRials.toString()) ||
      evidence.revisions.packaging !== quote.evidence.packagingRevision || quote.amount !== evidence.financial.grossShippingRials ||
      quote.subtotal !== evidence.financial.subtotalRials || quote.promotionDiscount !== evidence.financial.totalDiscountRials ||
      quote.shippingDiscount !== evidence.financial.shippingDiscountRials) throw changed();
  return quote;
}
