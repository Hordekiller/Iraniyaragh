import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { PublicBundleOffer, PublicBundlePreview } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { promotionsService, type PricingLine } from '../promotions/promotions.service';
import { MAX_CART_LINES } from './cart.constants';
import { cartLineLimitExceeded, hashCartValue, validateCartQuantity } from './cart-runtime';
import { cartInclude, pricingLines } from './cart-view';
import { loadPublicBundle, publicBundleWhere } from './public-bundle';

const money = (amount: bigint) => ({ amount: amount.toString(), currency: 'IRR' as const });
const compareVariant = (a: { variantId: string }, b: { variantId: string }) =>
  a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0;
const unavailable = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Bundle offer not found.' });
export const bundleQuoteChanged = () => new ConflictException({
  code: 'QUOTE_CHANGED', message: 'Bundle prices or availability changed. Review the current bundle preview.',
});

export function normalizePublicBundleReference(promotionId: string, expectedVersion: number) {
  if (typeof promotionId !== 'string' || !promotionId || promotionId.length > 64 || promotionId.trim() !== promotionId ||
    /\p{Cc}/u.test(promotionId) || !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 1 || expectedVersion > 2_147_483_647) {
    throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'A current bundle offer is required.' });
  }
  return { promotionId, expectedVersion };
}

/** The same ownership check precedes both a read-only preview and any mutation replay. */
export async function requirePublicBundleCustomer(tx: Prisma.TransactionClient, customerId: string, userId: string) {
  const active = await tx.customer.findFirst({ where: { id: customerId, userId, status: 'ACTIVE' }, select: { id: true } });
  if (!active) throw unavailable();
}

type ProjectedLine = PricingLine & { sku: string; title: string; available: number; addQuantity: number };
const availableStock = (inventory: { available: number }[]) => {
  const available = inventory.reduce((sum, balance) => sum + balance.available, 0);
  if (!Number.isSafeInteger(available) || available < 0) throw bundleQuoteChanged();
  return available;
};

/** Build a deterministic quote from the same transaction snapshot used by commit.
 * No cart, inventory, promotions or financial writes are possible here.
 */
export async function pricePublicBundle(
  tx: Prisma.TransactionClient, customerId: string, promotionId: string, expectedVersion: number, now: Date,
) {
  const items = (await loadPublicBundle(tx, promotionId, expectedVersion, now)).sort(compareVariant);
  const before = await tx.cart.findUnique({ where: { customerId }, include: { ...cartInclude(), couponIntent: true } });
  if (before?.items.some(({ variant }) => !variant.isActive || variant.status !== 'ACTIVE' || variant.product.status !== 'ACTIVE')) {
    throw bundleQuoteChanged();
  }
  const variants = await tx.productVariant.findMany({
    where: { id: { in: items.map(item => item.variantId) }, isActive: true, status: 'ACTIVE', product: { status: 'ACTIVE' } },
    select: {
      id: true, sku: true, title: true, salePrice: true, productId: true,
      product: { select: { name: true, categoryId: true, brandId: true } },
      inventory: { where: { warehouse: { isActive: true }, location: { isActive: true } }, select: { available: true } },
    },
  });
  if (variants.length !== items.length) throw unavailable();
  const byId = new Map(variants.map(variant => [variant.id, variant]));
  const projected = new Map<string, ProjectedLine>();
  for (const entry of before?.items ?? []) {
    const variant = entry.variant;
    projected.set(entry.variantId, {
      variantId: entry.variantId, productId: variant.productId,
      categoryId: variant.product.categoryId, brandId: variant.product.brandId,
      unitPrice: variant.salePrice, quantity: entry.quantity, sku: variant.sku,
      title: variant.title ?? variant.product.name, available: availableStock(variant.inventory), addQuantity: 0,
    });
  }
  for (const item of items) {
    const variant = byId.get(item.variantId);
    if (!variant) throw unavailable();
    const quantity = (projected.get(item.variantId)?.quantity ?? 0) + item.quantity;
    validateCartQuantity(quantity);
    projected.set(item.variantId, {
      variantId: item.variantId, productId: variant.productId,
      categoryId: variant.product.categoryId, brandId: variant.product.brandId,
      unitPrice: variant.salePrice, quantity, sku: variant.sku, title: variant.title ?? variant.product.name,
      available: availableStock(variant.inventory), addQuantity: item.quantity,
    });
  }
  if (projected.size > MAX_CART_LINES) throw cartLineLimitExceeded();
  const lines = [...projected.values()].sort(compareVariant);
  for (const line of lines) {
    validateCartQuantity(line.quantity);
    if (line.quantity > line.available) {
      throw new UnprocessableEntityException({ code: 'INSUFFICIENT_STOCK', message: 'Current stock cannot cover the proposed cart.' });
    }
  }

  const price = (input: PricingLine[]) => promotionsService.price(tx, {
    customerId, lines: input, shipping: 0n, shippingKnown: false, couponCode: before?.couponIntent?.code ?? null, now,
  });
  const previous = before ? await price(pricingLines(before).sort(compareVariant)) : null;
  const outcome = await price(lines);
  const selected = outcome.result.applied.find(rule => rule.promotionId === promotionId);
  const previousDiscount = previous?.result.applied.find(rule => rule.promotionId === promotionId)?.itemDiscount ?? 0n;
  if (!selected || selected.itemDiscount <= previousDiscount) throw bundleQuoteChanged();

  const promotion = promotionsService.cartView(outcome);
  const data = {
    promotionId, promotionVersion: expectedVersion, cartVersion: before?.version ?? 0,
    lines: lines.map(line => ({
      variantId: line.variantId, sku: line.sku, title: line.title, quantity: line.quantity,
      addQuantity: line.addQuantity, available: line.available, unitPrice: money(line.unitPrice),
      lineTotal: money(line.unitPrice * BigInt(line.quantity)),
    })),
    itemSubtotal: money(outcome.subtotal), promotion,
    previousPayable: money(previous ? previous.subtotal - previous.result.itemDiscount : 0n),
    addedBundleDiscount: money(selected.itemDiscount - previousDiscount),
  };
  // Do not hash the clock: identical current evidence must be retryable. The
  // promotion engine evaluates effective windows, limits and customer eligibility
  // anew each time, and every cart line's current price and availability is bound.
  const previewKey = hashCartValue(JSON.stringify({
    revision: 'public-bundle-preview-v1', customerId, cartId: before?.id ?? null,
    couponIntent: before?.couponIntent?.code ?? null, previous: previous ? promotionsService.cartView(previous) : null,
    data,
  }));
  const preview: PublicBundlePreview = { ...data, previewKey };
  return { preview, items };
}

/** At most 12 explicitly approved, currently sellable and applicable offers.
 * No public marketing price: the customer must still explicitly review a fresh
 * cart preview. The cap bounds pricing work and nothing is cached across users.
 */
export async function listPublicBundleOffers(
  tx: Prisma.TransactionClient, customerId: string, approved: string[], now: Date,
): Promise<PublicBundleOffer[]> {
  if (!approved.length) return [];
  const candidates = await tx.promotion.findMany({
    where: { ...publicBundleWhere(now), id: { in: approved } },
    orderBy: [{ priority: 'asc' }, { id: 'asc' }], take: 12,
    select: { id: true, name: true, version: true },
  });
  const offers: PublicBundleOffer[] = [];
  for (const candidate of candidates) {
    try {
      const { preview } = await pricePublicBundle(tx, customerId, candidate.id, candidate.version, now);
      offers.push({
        promotionId: candidate.id, promotionVersion: candidate.version, name: candidate.name,
        components: preview.lines.filter(line => line.addQuantity > 0).map(line => ({
          variantId: line.variantId, sku: line.sku, title: line.title, quantity: line.addQuantity,
        })),
      });
    } catch (error) {
      if (!(error instanceof NotFoundException || error instanceof ConflictException || error instanceof UnprocessableEntityException)) throw error;
      // Ineligible, unavailable or no longer beneficial: do not show a CTA.
    }
  }
  return offers;
}
