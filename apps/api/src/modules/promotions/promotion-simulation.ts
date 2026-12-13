import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PromotionSimulationInput, PromotionSimulationResponse } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { canonicalizeSku } from '../catalog/variant-identifiers';
import { MAX_CART_LINES, MAX_CART_QUANTITY } from '../orders/cart.constants';
import { DELIVERY_DESTINATION_ID } from '../orders/checkout-address';
import { latestDeliveryGeography } from '../orders/delivery-geography.service';
import { validatePromotionInput, type ValidPromotion } from './promotion-validation';
import { promotionsService } from './promotions.service';

const invalid = (message: string) => new BadRequestException({ code: 'INVALID_REQUEST', message });
const money = (n: bigint) => ({ amount: n.toString(), currency: 'IRR' as const });
const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);

export async function simulatePromotion(
  tx: Prisma.TransactionClient,
  input: PromotionSimulationInput,
  assertReferences: (value: ValidPromotion) => Promise<void>,
): Promise<PromotionSimulationResponse['data']> {
  if (!input || !Array.isArray(input.lines) || !input.lines.length || input.lines.length > MAX_CART_LINES) {
    throw invalid('Provide one to one hundred SKU lines.');
  }
  const skuLines = input.lines.map(line => {
    if (!line || typeof line.sku !== 'string' || !line.sku.trim() || line.sku.length > 120 ||
      /\p{Cc}/u.test(line.sku) || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_CART_QUANTITY) {
      throw invalid('Each line requires a real SKU and a valid quantity.');
    }
    return { skuKey: canonicalizeSku(line.sku), quantity: line.quantity };
  });
  if (new Set(skuLines.map(line => line.skuKey)).size !== skuLines.length) throw invalid('Duplicate SKUs are not supported.');
  if (!input.customer || typeof input.customer !== 'object') throw invalid('Choose a customer scenario.');
  const scenario = input.customer;
  let customerId: string | null = null;
  let hypothetical: { trade: boolean; firstPurchase: boolean } | undefined;
  if ('id' in scenario) {
    if (!isId(scenario.id) || !(await tx.customer.findFirst({ where: { id: scenario.id, status: 'ACTIVE' }, select: { id: true } }))) {
      throw invalid('An active customer is required.');
    }
    customerId = scenario.id;
  } else {
    if (typeof scenario.trade !== 'boolean' || typeof scenario.firstPurchase !== 'boolean') throw invalid('Choose account and purchase status.');
    hypothetical = { trade: scenario.trade, firstPurchase: scenario.firstPurchase };
  }

  const destination = input.destination;
  if (destination !== undefined) {
    if (!destination || !Number.isSafeInteger(destination.version) || destination.version < 1 ||
      typeof destination.provinceId !== 'string' || !DELIVERY_DESTINATION_ID.test(destination.provinceId) ||
      typeof destination.cityId !== 'string' || !DELIVERY_DESTINATION_ID.test(destination.cityId)) throw invalid('Invalid destination.');
    const catalog = await latestDeliveryGeography(tx);
    if (destination.version !== catalog.version) throw new ConflictException({ code: 'STALE_VERSION', message: 'Reload destinations.' });
    if (!catalog.provinces.some(province => province.id === destination.provinceId &&
      province.cities.some(city => city.id === destination.cityId))) throw invalid('Unknown destination.');
  }
  let shipping = 0n;
  if (input.shippingMethodCode !== undefined) {
    if (!isId(input.shippingMethodCode)) throw invalid('Invalid shipping method.');
    const method = await tx.shippingMethod.findUnique({ where: { code: input.shippingMethodCode }, select: { isActive: true, amount: true } });
    if (!method?.isActive) throw new ConflictException({ code: 'SHIPPING_UNAVAILABLE', message: 'Select an active shipping method.' });
    shipping = method.amount;
  }
  if (input.couponCode !== undefined && (typeof input.couponCode !== 'string' || input.couponCode.length > 80)) {
    throw invalid('Invalid coupon code.');
  }

  const rows = await tx.productVariant.findMany({
    where: { skuKey: { in: skuLines.map(line => line.skuKey) }, isActive: true, status: 'ACTIVE', product: { status: 'ACTIVE' } },
    select: { id: true, sku: true, skuKey: true, productId: true, salePrice: true,
      product: { select: { categoryId: true, brandId: true } },
      inventory: { where: { warehouse: { isActive: true }, location: { isActive: true } }, select: { available: true } },
    },
  });
  const requested = new Map(skuLines.map(line => [line.skuKey, line.quantity]));
  if (rows.length !== skuLines.length) throw invalid('One or more SKUs are unavailable for sale.');
  rows.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const lines = rows.map(row => ({
    variantId: row.id, productId: row.productId, ...row.product,
    unitPrice: row.salePrice, quantity: requested.get(row.skuKey)!,
  }));

  const draft = input.draft === undefined ? undefined : await simulationDraft(tx, input.draft, assertReferences);
  const priced = await promotionsService.price(tx, {
    customerId, lines, shipping, shippingMethodCode: input.shippingMethodCode, destination,
    couponCode: input.couponCode ?? null, now: new Date(), simulation: { ...hypothetical, draft },
  });
  const view = promotionsService.cartView(priced);
  const allocations = new Map<string, bigint>();
  for (const promotion of priced.result.applied) {
    for (const allocation of promotion.allocations) {
      allocations.set(allocation.variantId, (allocations.get(allocation.variantId) ?? 0n) + allocation.amount);
    }
  }
  return {
    lines: rows.map(row => {
      const quantity = requested.get(row.skuKey)!;
      const units = BigInt(quantity);
      const subtotal = row.salePrice * units;
      const discount = allocations.get(row.id) ?? 0n;
      const payable = subtotal - discount;
      return { sku: row.sku, quantity, available: row.inventory.reduce((total, balance) => total + balance.available, 0),
        unitPrice: money(row.salePrice), subtotal: money(subtotal), discount: money(discount), payable: money(payable),
        netUnitPrice: payable % units === 0n ? money(payable / units) : null };
    }),
    subtotal: money(priced.subtotal), itemDiscount: view.itemDiscount, shipping: money(shipping),
    shippingDiscount: money(priced.result.shippingDiscount),
    tradeItemDiscount: money(priced.result.applied.reduce((sum, rule) => sum + (rule.tradeOnly ? rule.itemDiscount : 0n), 0n)),
    payable: money(priced.subtotal + shipping - priced.result.totalDiscount),
    applied: view.applied, rejected: priced.rejected ?? [], couponError: view.couponError,
  };
}

async function simulationDraft(
  tx: Prisma.TransactionClient,
  input: NonNullable<PromotionSimulationInput['draft']>,
  assertReferences: (value: ValidPromotion) => Promise<void>,
) {
  if (!input || typeof input !== 'object' || (input.id !== undefined && !isId(input.id))) throw invalid('Invalid promotion draft.');
  const valid = validatePromotionInput(input.promotion);
  await assertReferences(valid);
  const stored = input.id ? await tx.promotion.findUnique({ where: { id: input.id }, select: { usedCount: true } }) : null;
  if (input.id && !stored) throw invalid('Promotion being edited no longer exists.');
  const id = input.id ?? 'unsaved-promotion';
  return { ...valid, id, usedCount: stored?.usedCount ?? 0, engine: { ...valid, id, couponId: null } };
}
