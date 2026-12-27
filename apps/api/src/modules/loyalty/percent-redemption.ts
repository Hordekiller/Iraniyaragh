import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { RedemptionOption, RedemptionTerms } from '@iranyaragh/contracts';
import { cartInclude, pricingLines, type PricedCartRow } from '../orders/cart-view';
import { promotionsService } from '../promotions/promotions.service';

type Tx = Prisma.TransactionClient;
const max = 9223372036854775807n;
const amount = (s: unknown): s is string => typeof s === 'string' && /^[1-9][0-9]{0,18}$/u.test(s) && BigInt(s) <= max;
export const tierGate = () => process.env.LOYALTY_PERCENT_REDEMPTION_ENABLED === 'true' && process.env.PAYMENT_PROVIDER_MODE === 'live';
export const digest = (terms: unknown) => createHash('sha256').update(JSON.stringify(terms)).digest('hex');
export const staleTier = () => new ConflictException({ code: 'QUOTE_CHANGED', message: 'Review the current points, terms and checkout quote.' });
const invalid = () => new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Explicit, valid percentage redemption terms required.' });

export function validateTerms(input: unknown): RedemptionTerms {
  const row = input as RedemptionTerms;
  if (!row || Object.keys(row).length !== 8 || typeof row.enabled !== 'boolean' ||
      !Array.isArray(row.tiers) || !row.tiers.length || row.tiers.length > 10 ||
      !amount(row.capIrr) || !(row.minimumIrr === '0' || amount(row.minimumIrr)) ||
      !['NONE', 'AFTER_PROMOTIONS'].includes(row.stacking) ||
      row.refund !== 'MANUAL_REVIEW' || row.earnedExpiry !== 'NO_AUTOMATIC_EXPIRY' ||
      !Array.isArray(row.excludedVariantIds) || row.excludedVariantIds.length > 100 ||
      row.excludedVariantIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(id)) ||
      new Set(row.excludedVariantIds).size !== row.excludedVariantIds.length) throw invalid();
  let previous = 0;
  const tiers = row.tiers.map(t => {
    if (!t || Object.keys(t).some(key => !['percent', 'points', 'capIrr'].includes(key)) ||
        !Number.isInteger(t.percent) || t.percent <= previous || t.percent > 10 || !amount(t.points) ||
        (Object.hasOwn(t, 'capIrr') && (!amount(t.capIrr) || BigInt(t.capIrr) > BigInt(row.capIrr)))) throw invalid();
    previous = t.percent;
    // Preserve the canonical digest of previously approved revisions without a tier cap.
    return { percent: t.percent, points: t.points, ...(t.capIrr !== undefined && { capIrr: t.capIrr }) };
  });
  return { enabled: row.enabled, tiers, minimumIrr: row.minimumIrr, capIrr: row.capIrr,
    excludedVariantIds: row.excludedVariantIds, stacking: row.stacking, refund: row.refund, earnedExpiry: row.earnedExpiry };
}

export async function tierSettings(tx: Tx) {
  const last = await tx.loyaltyTierRevision.findFirst({ orderBy: { version: 'desc' } });
  const terms = last ? validateTerms(last.terms) : null;
  if (last && digest(terms) !== last.digest) throw staleTier();
  return { version: last?.version ?? 0, terms, operational: Boolean(terms?.enabled && tierGate()) };
}

export type Context = {
  customerId: string; cart: PricedCartRow; quoteId: string | null; subtotal: bigint;
  shipping: bigint; promotion: bigint; shippingDiscount: bigint;
};
export async function percentageOptions(tx: Tx, ctx: Context): Promise<RedemptionOption[]> {
  const { version, terms, operational } = await tierSettings(tx);
  if (!terms || !operational || (terms.stacking === 'NONE' && ctx.promotion > 0n) ||
      ctx.cart.items.some(i => terms.excludedVariantIds.includes(i.variantId))) return [];
  const eligible = ctx.subtotal - ctx.promotion + ctx.shippingDiscount;
  const before = ctx.subtotal + ctx.shipping - ctx.promotion;
  if (eligible < BigInt(terms.minimumIrr) || before < eligible || before > max) return [];
  const [balance] = await tx.$queryRaw<{available: string}[]>`
    SELECT (COALESCE((SELECT SUM(points) FROM "LoyaltyEntry" WHERE "customerId" = c.id),0)
      - COALESCE((SELECT SUM(points) FROM "LoyaltyRedemptionReservation"
          WHERE "customerId" = c.id AND state IN ('RESERVED','CONSUMED')),0))::text AS available
    FROM "Customer" c WHERE c.id = ${ctx.customerId} AND c.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM "OutboxEvent" e
        JOIN "Payment" p ON p.id=e."aggregateId" AND e."aggregateType"='payment'
        JOIN "Order" o ON o.id=p."orderId"
        LEFT JOIN "LoyaltyReferral" r ON r."customerId"=o."customerId"
        WHERE e.topic IN ('PAYMENT_VERIFIED','PAYMENT_REFUNDED') AND e."consumedAt" IS NULL
          AND p."gatewayEnvironment"='live' AND (o."customerId"=c.id OR r."inviterId"=c.id))`;
  if (!balance || !amount(balance.available)) return [];
  const lines = pricingLines(ctx.cart).map(line => ({ ...line, unitPrice: line.unitPrice.toString() }));
  return terms.tiers.flatMap(({ percent, points, capIrr }) => {
    const cap = BigInt(capIrr ?? terms.capIrr);
    const raw = eligible * BigInt(percent) / 100n;
    const discount = raw < cap ? raw : cap;
    if (!discount || BigInt(points) > BigInt(balance.available)) return [];
    const option = { version, percent, points, discountIrr: String(discount), payableIrr: String(before - discount) };
    return [{ ...option, key: digest([ctx.customerId, ctx.cart.id, ctx.cart.version, lines, ctx.quoteId, terms,
      String(ctx.promotion), String(ctx.shippingDiscount), String(ctx.shipping), option]) }];
  });
}

export async function customerOptions(tx: Tx, userId: string, quoteId?: string) {
  if (!tierGate()) return [];
  const customer = await tx.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { id: true } });
  if (!customer) return [];
  const customerId = customer.id;
  const cart = await tx.cart.findUnique({ where: { customerId }, include: { ...cartInclude(), couponIntent: true } });
  if (!cart?.items.length) return [];
  const subtotal = cart.items.reduce((s,i) => s + i.variant.salePrice * BigInt(i.quantity), 0n);
  const now = new Date();
  if (quoteId !== undefined) {
    const quote = await tx.shippingQuote.findFirst({ where: { id: quoteId, customerId, cartId: cart.id, cartVersion: cart.version,
      subtotal, consumedAt: null, expiresAt: { gt: now } } });
    if (!quote || quote.mode === 'DYNAMIC' || quote.shippingDiscount === null) return [];
    return percentageOptions(tx, { cart, customerId, subtotal, quoteId, shipping: quote.amount,
      promotion: quote.promotionDiscount, shippingDiscount: quote.shippingDiscount });
  }
  const priced = await promotionsService.price(tx, { customerId, lines: pricingLines(cart), shipping: 0n,
    shippingKnown: false, couponCode: cart.couponIntent?.code ?? null, now });
  return percentageOptions(tx, { cart, customerId, subtotal, quoteId: null, shipping: 0n,
    promotion: priced.result.totalDiscount, shippingDiscount: 0n });
}
