import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { TradeQuickOrderInput, TradeQuickOrderPreview } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { canonicalizeSku } from '../catalog/variant-identifiers';
import { promotionsService } from '../promotions/promotions.service';
import { MAX_CART_LINES, MAX_CART_QUANTITY } from './cart.constants';
import { hashCartValue } from './cart-runtime';
import { cartInclude, pricingLines } from './cart-view';

const invalid = () => new BadRequestException({ code: 'INVALID_REQUEST', message: 'Provide valid, distinct SKUs and quantities.' });
const money = (amount: bigint) => ({ amount: amount.toString(), currency: 'IRR' as const });

export function normalizeTradeQuickOrder(input: TradeQuickOrderInput) {
  if (!input || !Array.isArray(input.lines) || !input.lines.length || input.lines.length > MAX_CART_LINES) throw invalid();
  const lines = input.lines.map(row => {
    if (!row || typeof row.sku !== 'string' || !row.sku.trim() || row.sku.length > 120 ||
      /\p{Cc}/u.test(row.sku) || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > MAX_CART_QUANTITY) throw invalid();
    return { sku: canonicalizeSku(row.sku), quantity: row.quantity };
  });
  if (new Set(lines.map(row => row.sku)).size !== lines.length) throw invalid();
  return lines.sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
}

export async function requireTradeCustomer(db: Prisma.TransactionClient, customerId: string) {
  const approved = await db.customerTradeAccount.findFirst({
    where: { customerId, status: 'APPROVED', customer: { status: 'ACTIVE' } }, select: { customerId: true },
  });
  if (!approved) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'An approved trade account is required.' });
}

type Line = TradeQuickOrderPreview['lines'][number];

export async function priceTradeQuickOrder(
  tx: Prisma.TransactionClient,
  customerId: string,
  request: TradeQuickOrderInput['lines'],
  now: Date,
): Promise<{ preview: TradeQuickOrderPreview; items: { variantId: string; quantity: number }[] }> {
  const [variants, cart] = await Promise.all([
    tx.productVariant.findMany({
      where: { skuKey: { in: request.map(row => row.sku) }, isActive: true, status: 'ACTIVE', product: { status: 'ACTIVE' } },
      select: { id: true, sku: true, skuKey: true, productId: true, salePrice: true,
        product: { select: { categoryId: true, brandId: true } },
        inventory: { where: { warehouse: { isActive: true }, location: { isActive: true } }, select: { available: true } },
      },
    }),
    tx.cart.findUnique({ where: { customerId }, include: { ...cartInclude(), couponIntent: true } }),
  ]);
  if (cart?.items.some(({ variant }) => !variant.isActive || variant.status !== 'ACTIVE' || variant.product.status !== 'ACTIVE')) {
    throw new ConflictException({ code: 'QUOTE_CHANGED', message: 'Remove unavailable cart items before reviewing a trade quick order.' });
  }
  const soldBySku = new Map(variants.map(row => [row.skuKey, row]));
  const existing = new Map((cart ? pricingLines(cart) : []).map(line => [line.variantId, line]));
  const items: { variantId: string; quantity: number }[] = [];
  const lines = request.map((row): Line => {
    const found = soldBySku.get(row.sku);
    const base = { sku: row.sku, quantity: row.quantity, projectedLineTotal: null };
    if (!found) return { ...base, status: 'SKU_UNAVAILABLE', available: null, unitPrice: null };
    const quantity = (existing.get(found.id)?.quantity ?? 0) + row.quantity;
    const available = Math.max(0, found.inventory.reduce((sum, balance) => sum + balance.available, 0));
    const availableToAdd = Math.max(0, available - (existing.get(found.id)?.quantity ?? 0));
    const status = quantity > MAX_CART_QUANTITY ? 'CART_QUANTITY_LIMIT'
      : quantity > available ? 'INSUFFICIENT_STOCK' : 'READY';
    items.push({ variantId: found.id, quantity: row.quantity });
    existing.set(found.id, { variantId: found.id, productId: found.productId, ...found.product, unitPrice: found.salePrice, quantity });
    return { ...base, sku: found.sku, status, available: availableToAdd, unitPrice: money(found.salePrice) };
  });
  if (existing.size > MAX_CART_LINES) {
    for (const row of lines) if (row.status === 'READY') row.status = 'CART_QUANTITY_LIMIT';
  }
  if (lines.some(row => row.status !== 'READY')) {
    return { preview: { lines, previewKey: null, itemSubtotal: null, cartPayable: null }, items: [] };
  }

  const pricing = await promotionsService.price(tx, {
    customerId, lines: [...existing.values()].sort((a, b) => a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0),
    shipping: 0n, shippingKnown: false, couponCode: cart?.couponIntent?.code ?? null, now,
  });
  const allocation = new Map<string, bigint>();
  for (const rule of pricing.result.applied) {
    for (const entry of rule.allocations) allocation.set(entry.variantId, (allocation.get(entry.variantId) ?? 0n) + entry.amount);
  }
  lines.forEach((line, index) => {
    const item = items[index];
    const priced = item && existing.get(item.variantId);
    if (priced) line.projectedLineTotal = money(priced.unitPrice * BigInt(priced.quantity) - (allocation.get(priced.variantId) ?? 0n));
  });
  const itemSubtotal = money(pricing.subtotal);
  const cartPayable = money(pricing.subtotal - pricing.result.itemDiscount);
  const evidence = { cartVersion: cart?.version ?? 0, items, lines,
    applied: promotionsService.cartView(pricing).applied, itemSubtotal, cartPayable };
  return { preview: { lines, itemSubtotal, cartPayable,
    previewKey: hashCartValue(JSON.stringify(evidence)) }, items };
}
