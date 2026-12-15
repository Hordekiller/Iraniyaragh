import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { CommerceEstimate, CommerceEstimateInput, DeliveryDestination, QuantityPricePoint, ShippingEstimate } from '@iranyaragh/contracts';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { evaluatePromotions, lineEligible, matchesShippingGeography, type EngineLine, type EnginePromotion, type EngineResult } from '../promotions/promotion-engine';
import { promotionsService, type PricingLine } from '../promotions/promotions.service';
import { MAX_CART_LINES, MAX_CART_QUANTITY } from './cart.constants';
import { cartInclude, pricingLines } from './cart-view';
import { DELIVERY_DESTINATION_ID } from './checkout-address';
import { latestDeliveryGeography } from './delivery-geography.service';

const invalid = () => new BadRequestException({ code: 'INVALID_REQUEST', message: 'A valid commerce estimate basket and destination are required.' });
const money = (n: bigint) => ({ amount: n.toString(), currency: 'IRR' as const });
const activeVariant = { isActive: true, status: 'ACTIVE', product: { status: 'ACTIVE' } } as const;

@Injectable()
export class CommerceEstimateService {
  constructor(private readonly prisma: PrismaService) {}

  estimate(input: CommerceEstimateInput, userId: string | null): Promise<CommerceEstimate> {
    if (!input?.basket || typeof input.basket !== 'object') throw invalid();
    const basket = input.basket;
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const customer = userId ? await tx.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { id: true } }) : null;
      if (userId && !customer) {
        throw new ForbiddenException({ code: 'CUSTOMER_ACCOUNT_REQUIRED', message: 'An active customer account is required.' });
      }
      const { lines, availability, couponCode } = 'cart' in basket
        ? await this.readCart(tx, basket.cart, customer?.id)
        : await this.readLines(tx, basket.lines);
      const geographyConfigured = await this.checkDestination(tx, input.destination);
      const priced = await promotionsService.price(tx, {
        customerId: customer?.id ?? null, lines, destination: input.destination, couponCode, shipping: 0n,
        shippingKnown: false, now: new Date(), insights: true,
      });
      const promotion = promotionsService.cartView(priced);
      if (!priced.insights) return { lines: [], shipping: null, promotion };
      const context = priced.insights;
      const availableBasket = lines.every(line => (availability.get(line.variantId) ?? 0) >= line.quantity);
      const shipping = availableBasket ? await this.shippingEstimate(tx, context, input.destination, geographyConfigured) : null;
      return {
        shipping, promotion,
        lines: context.lines.map(line => {
          const alternatives = context.candidates.filter(rule => rule.kind === 'TIERED_UNIT_PRICE' && lineEligible(line, rule.targets));
          const thresholds = new Set(alternatives.flatMap(rule => rule.quantityTiers?.map(tier => tier.minimumQuantity) ?? []));
          const max = availability.get(line.variantId) ?? 0;
          // Detail pages can show all thresholds for a SKU; the cart only needs
          // the next effective offer per line and cannot fan out per tier.
          const showAllTiers = !('cart' in basket) && lines.length === 1;
          const supported = [...thresholds].filter(q => q <= max && (showAllTiers || q !== line.quantity)).sort((a, b) => a - b);
          const considered = showAllTiers ? supported.slice(0, 12) : supported.filter(q => q > line.quantity).slice(0, 1);
          const tiers = considered.flatMap(quantity => {
            const tier = quantityPrice(context, line, quantity, quantity === line.quantity ? priced.result : undefined);
            return tier && tier.tierSaving.amount !== '0' ? [tier] : [];
          });
          return {
            variantId: line.variantId, quantity: line.quantity, publicUnitPrice: money(line.unitPrice),
            current: max >= line.quantity ? quantityPrice(context, line, line.quantity, priced.result) : null,
            tiers,
          };
        }),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private async readCart(tx: Prisma.TransactionClient, useCart: boolean, customerId?: string) {
    if (useCart !== true || !customerId) throw invalid();
    const cart = await tx.cart.findUnique({ where: { customerId }, include: { ...cartInclude(), couponIntent: true } });
    if (!cart) return { lines: [], availability: new Map<string, number>(), couponCode: null };
    if (cart.items.some(({ variant }) => !variant.isActive || variant.status !== 'ACTIVE' || variant.product.status !== 'ACTIVE')) {
      throw new ConflictException({ code: 'QUOTE_CHANGED', message: 'Refresh the cart before estimating prices.' });
    }
    return {
      lines: pricingLines(cart), couponCode: cart.couponIntent?.code ?? null,
      availability: new Map(cart.items.map(item => [item.variantId, item.variant.inventory.reduce((sum, balance) => sum + balance.available, 0)])),
    };
  }

  private async readLines(tx: Prisma.TransactionClient, input: { variantId: string; quantity: number }[]) {
    if (!Array.isArray(input) || !input.length || input.length > MAX_CART_LINES) throw invalid();
    const quantities = new Map<string, number>();
    for (const row of input) {
      if (!row || typeof row.variantId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/u.test(row.variantId) ||
        quantities.has(row.variantId) || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > MAX_CART_QUANTITY) throw invalid();
      quantities.set(row.variantId, row.quantity);
    }
    const found = await tx.productVariant.findMany({
      where: { id: { in: [...quantities.keys()] }, ...activeVariant }, orderBy: { id: 'asc' },
      select: { id: true, productId: true, salePrice: true, product: { select: { categoryId: true, brandId: true } },
        inventory: { where: { warehouse: { isActive: true }, location: { isActive: true } }, select: { available: true } },
      },
    });
    if (found.length !== quantities.size) throw invalid();
    const lines: PricingLine[] = found.map(row => ({
      variantId: row.id, productId: row.productId, ...row.product, unitPrice: row.salePrice, quantity: quantities.get(row.id)!,
    }));
    return { lines, couponCode: null, availability: new Map(found.map(row => [row.id, row.inventory.reduce((sum, balance) => sum + balance.available, 0)])) };
  }

  private async checkDestination(tx: Prisma.TransactionClient, destination?: DeliveryDestination) {
    if (destination === undefined) return Boolean(await tx.deliveryGeographyRevision.findFirst({ select: { version: true } }));
    if (!destination || !Number.isSafeInteger(destination.version) || destination.version < 1 ||
      typeof destination.provinceId !== 'string' || !DELIVERY_DESTINATION_ID.test(destination.provinceId) ||
      typeof destination.cityId !== 'string' || !DELIVERY_DESTINATION_ID.test(destination.cityId)) throw invalid();
    const catalog = await latestDeliveryGeography(tx);
    if (catalog.version !== destination.version) throw new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED', message: 'Reload destinations.' });
    if (!catalog.provinces.some(province => province.id === destination.provinceId && province.cities.some(city => city.id === destination.cityId))) throw invalid();
    return true;
  }

  private async shippingEstimate(tx: Prisma.TransactionClient, context: EngineContext, destination: DeliveryDestination | undefined, geographyConfigured: boolean): Promise<ShippingEstimate | null> {
    const possible = context.candidates.filter(rule => rule.kind === 'FREE_SHIPPING' &&
      context.lines.some(line => lineEligible(line, rule.targets)));
    if (!possible.length) return destination ? { state: 'UNAVAILABLE' } : null;
    if (!destination) return geographyConfigured ? { state: 'CHOOSE_DESTINATION' } : null;
    const methods = await tx.shippingMethod.findMany({ where: { isActive: true, amount: { gt: 0 } }, orderBy: { code: 'asc' } });
    const subtotal = context.lines.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n);
    const progress: Extract<ShippingEstimate, { state: 'PROGRESS' }>[] = [];
    for (const method of methods) {
      const actual = evaluatePromotions({ ...context, destination, shipping: method.amount, shippingMethodCode: method.code });
      if (actual.shippingDiscount === method.amount) return { state: 'FREE', methodTitle: method.title };
      for (const rule of possible) {
        if ((rule.shippingMethodCode && rule.shippingMethodCode !== method.code) || !matchesShippingGeography(rule.shippingGeography, destination) ||
          (rule.maxDiscount !== null && rule.maxDiscount < method.amount) || (rule.maxOrder !== null && subtotal > rule.maxOrder)) continue;
        const minimum = rule.minOrder ?? 0n;
        const quantity = context.lines.filter(line => lineEligible(line, rule.targets)).reduce((total, line) => total + line.quantity, 0);
        const required = rule.shippingMinimumQuantity ?? 0;
        const qualifyingAmount = subtotal < minimum ? minimum - subtotal : 0n;
        const qualifyingQuantity = Math.max(0, required - quantity);
        if (qualifyingAmount === 0n && qualifyingQuantity === 0) continue;
        const amountProgress = minimum > 0n && subtotal < minimum ? Number(100n * subtotal / minimum) : 100;
        const quantityProgress = qualifyingQuantity ? Math.floor(100 * quantity / required) : 100;
        progress.push({ state: 'PROGRESS', methodTitle: method.title, remainingAmount: money(qualifyingAmount),
          remainingQuantity: qualifyingQuantity, progress: Math.min(amountProgress, quantityProgress) });
      }
    }
    return progress.sort((a, b) => b.progress - a.progress)[0] ?? { state: 'UNAVAILABLE' };
  }
}

type EngineContext = { lines: EngineLine[]; candidates: EnginePromotion[] };

function quantityPrice(context: EngineContext, line: EngineLine, quantity: number, current?: EngineResult): QuantityPricePoint | null {
  const result = current ?? evaluatePromotions({
    ...context, lines: context.lines.map(item => item === line ? { ...item, quantity } : item), shipping: 0n,
  });
  let tierSaving = 0n;
  let totalSaving = 0n;
  let tradeSaving = 0n;
  for (const rule of result.applied) {
    const amount = rule.allocations.find(allocation => allocation.variantId === line.variantId)?.amount ?? 0n;
    totalSaving += amount;
    if (rule.kind === 'TIERED_UNIT_PRICE') tierSaving += amount;
    if (rule.tradeOnly) tradeSaving += amount;
  }
  if (!tierSaving && !tradeSaving) return null;
  const units = BigInt(quantity);
  const lineTotal = line.unitPrice * units - totalSaving;
  return { quantity, lineTotal: money(lineTotal), unitPrice: lineTotal % units === 0n ? money(lineTotal / units) : null,
    tierSaving: money(tierSaving), tradeSaving: money(tradeSaving), trade: tradeSaving > 0n };
}
