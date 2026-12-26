import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { MAX_CART_QUANTITY } from './cart.constants';

const unavailable = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Bundle offer not found.' });

/**
 * Visibility is explicit and default-off. Only operator-approved automatic,
 * non-targeted public offers can be added as a set. The existing promotion
 * engine still decides actual applicability and checkout redemption.
 */
export async function loadPublicBundle(
  tx: Prisma.TransactionClient,
  promotionId: string,
  expectedVersion: number,
  now: Date,
  allowlist = process.env.PUBLIC_BUNDLE_PROMOTION_IDS,
): Promise<Array<{ variantId: string; quantity: number }>> {
  const approved = publicBundleApprovalIds(allowlist);
  if (!approved.includes(promotionId)) throw unavailable();
  const promotion = await tx.promotion.findFirst({
    where: { ...publicBundleWhere(now), id: promotionId, version: expectedVersion },
    select: { bundleComponents: true },
  });
  if (!promotion) throw unavailable();
  const components = promotion.bundleComponents;
  if (!Array.isArray(components) || components.length < 2 || components.length > 12) throw unavailable();
  const items: Array<{ variantId: string; quantity: number }> = [];
  for (const component of components) {
    if (!component || typeof component !== 'object' || Array.isArray(component)) throw unavailable();
    const { variantId, quantity } = component;
    if (typeof variantId !== 'string' || !variantId || variantId.length > 64 || variantId.trim() !== variantId ||
      typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_CART_QUANTITY ||
      items.some(item => item.variantId === variantId)) throw unavailable();
    items.push({ variantId, quantity });
  }
  return items;
}

/** No wildcard or default offer. An overlarge operator allowlist fails closed. */
export function publicBundleApprovalIds(allowlist = process.env.PUBLIC_BUNDLE_PROMOTION_IDS): string[] {
  const approved = (allowlist ?? '').split(',').map(id => id.trim()).filter(Boolean);
  if (approved.length > 100 || approved.some(id => !/^[A-Za-z0-9_-]{1,64}$/u.test(id))) return [];
  return [...new Set(approved)];
}

export function publicBundleWhere(now: Date): Prisma.PromotionWhereInput {
  return {
    kind: 'FIXED_BUNDLE_PRICE', mode: 'AUTOMATIC', isActive: true, tradeOnly: false,
    customerId: null, firstPurchaseOnly: false,
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    ],
    targets: { none: {} },
  };
}
