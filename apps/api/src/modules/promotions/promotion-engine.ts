/**
 * Pure, deterministic promotion pricing. Integer IRR (`bigint`) arithmetic only;
 * percentages round half-up exactly once per promotion. No I/O: eligibility that
 * needs the database (dates, usage, customer) is resolved by the caller.
 */
import type { DeliveryDestination, ShippingGeographyRule, PromotionBundleComponent, PromotionKind, PromotionQuantityTier, PromotionSimulationRejection } from '@iranyaragh/contracts';

export type EngineKind = PromotionKind;
export type EngineTarget = { type: 'PRODUCT' | 'VARIANT' | 'CATEGORY' | 'BRAND'; targetId: string; exclude: boolean };

export type EngineLine = {
  variantId: string;
  productId: string;
  /** The line's category and all its ancestors. */
  categoryIds: string[];
  brandId: string | null;
  unitPrice: bigint;
  quantity: number;
};

export type EnginePromotion = {
  id: string;
  couponId: string | null;
  name: string;
  kind: EngineKind;
  percentBp: number | null;
  amount: bigint | null;
  maxDiscount: bigint | null;
  minOrder: bigint | null;
  maxOrder: bigint | null;
  stackable: boolean;
  priority: number;
  targets: EngineTarget[];
  quantityTiers?: PromotionQuantityTier[];
  tradeOnly?: boolean;
  bundleComponents?: PromotionBundleComponent[];
  shippingMinimumQuantity?: number | null;
  shippingMethodCode?: string | null;
  shippingGeography?: ShippingGeographyRule | null;
};

export type LineAllocation = { variantId: string; amount: bigint };
export type AppliedPromotion = {
  promotionId: string;
  couponId: string | null;
  name: string;
  kind: EngineKind;
  tradeOnly?: true;
  itemDiscount: bigint;
  shippingDiscount: bigint;
  allocations: LineAllocation[];
};
export type EngineResult = {
  applied: AppliedPromotion[];
  itemDiscount: bigint;
  shippingDiscount: bigint;
  totalDiscount: bigint;
};

export function lineEligible(line: EngineLine, targets: EngineTarget[]): boolean {
  const matches = (t: EngineTarget) =>
    (t.type === 'PRODUCT' && t.targetId === line.productId) ||
    (t.type === 'VARIANT' && t.targetId === line.variantId) ||
    (t.type === 'CATEGORY' && line.categoryIds.includes(t.targetId)) ||
    (t.type === 'BRAND' && line.brandId !== null && t.targetId === line.brandId);
  if (targets.some((t) => t.exclude && matches(t))) return false;
  const includes = targets.filter((t) => !t.exclude);
  return includes.length === 0 || includes.some(matches);
}

const gross = (l: EngineLine) => l.unitPrice * BigInt(l.quantity);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

function distribute(total: bigint, remaining: bigint[], eligible: number[]): bigint[] {
  const base = eligible.reduce((s, i) => s + remaining[i]!, 0n);
  const out = remaining.map(() => 0n);
  if (total <= 0n || base <= 0n) return out;
  const rems: { i: number; r: bigint }[] = [];
  let given = 0n;
  for (const i of eligible) {
    const share = (total * remaining[i]!) / base;
    out[i] = share;
    given += share;
    rems.push({ i, r: (total * remaining[i]!) % base });
  }
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  let left = total - given;
  for (const { i } of rems) {
    if (left === 0n) break;
    if (out[i]! < remaining[i]!) {
      out[i]! += 1n;
      left -= 1n;
    }
  }
  return out;
}

type State = { remaining: bigint[]; shipping: bigint };

function bundleBase(promo: EnginePromotion, lines: EngineLine[], remaining: bigint[]) {
  const components = promo.bundleComponents ?? [];
  if (components.length < 2 || promo.amount === null) return { amount: 0n, portions: [] };
  const byVariant = new Map(lines.map((line, index) => [line.variantId, index]));
  const parts = components.map(component => ({ ...component, index: byVariant.get(component.variantId) }));
  if (parts.some(part => part.index === undefined)) return { amount: 0n, portions: [] };

  const bundles = Math.min(...parts.map(part => Math.floor(lines[part.index!]!.quantity / part.quantity)));
  if (bundles === 0) return { amount: 0n, portions: [] };
  const portions = remaining.map(() => 0n);
  for (const part of parts) {
    const index = part.index!;
    portions[index] = remaining[index]! * BigInt(bundles * part.quantity) / BigInt(lines[index]!.quantity);
  }
  const total = portions.reduce((sum, value) => sum + value, 0n);
  const target = promo.amount * BigInt(bundles);
  return { amount: total > target ? total - target : 0n, portions };
}

function tierDiscount(promo: EnginePromotion, line: EngineLine, remaining: bigint): bigint {
  const tier = promo.quantityTiers?.findLast(item => line.quantity >= item.minimumQuantity);
  if (!tier) return 0n;
  const tierTotal = BigInt(tier.unitPrice) * BigInt(line.quantity);
  return remaining > tierTotal ? remaining - tierTotal : 0n;
}

function applyOne(
  promo: EnginePromotion,
  lines: EngineLine[],
  state: State,
  orderValue: bigint,
): AppliedPromotion | null {
  if (promo.minOrder !== null && orderValue < promo.minOrder) return null;
  if (promo.maxOrder !== null && orderValue > promo.maxOrder) return null;
  const eligible = lines.map((l, i) => (lineEligible(l, promo.targets) ? i : -1)).filter((i) => i >= 0);
  if (eligible.length === 0) return null;
  const alloc = lines.map(() => 0n);
  let item = 0n;
  let ship = 0n;
  const eligibleTotal = eligible.reduce((s, i) => s + state.remaining[i]!, 0n);
  if (promo.kind === 'FREE_SHIPPING') {
    if (promo.shippingMinimumQuantity && eligible.reduce((count, i) => count + lines[i]!.quantity, 0) < promo.shippingMinimumQuantity) return null;
    ship = state.shipping;
    if (promo.maxDiscount !== null) ship = min(ship, promo.maxDiscount);
  } else if (promo.kind === 'FIXED_BUNDLE_PRICE') {
    const bundle = bundleBase(promo, lines, state.remaining);
    item = promo.maxDiscount === null ? bundle.amount : min(bundle.amount, promo.maxDiscount);
    if (item > 0n) distribute(item, bundle.portions, eligible).forEach((value, index) => (alloc[index] = value));
  } else if (promo.kind === 'FIXED_ITEM' || promo.kind === 'TIERED_UNIT_PRICE') {
    for (const i of eligible) {
      const line = lines[i]!;
      const remainder = state.remaining[i]!;
      const d = promo.kind === 'TIERED_UNIT_PRICE'
        ? tierDiscount(promo, line, remainder)
        : min((promo.amount ?? 0n) * BigInt(line.quantity), remainder);
      alloc[i] = d;
      item += d;
    }
    if (promo.maxDiscount !== null && item > promo.maxDiscount) {
      const capped = distribute(promo.maxDiscount, alloc, eligible);
      capped.forEach((v, i) => (alloc[i] = v));
      item = promo.maxDiscount;
    }
  } else {
    let total =
      promo.kind === 'PERCENTAGE'
        ? (eligibleTotal * BigInt(promo.percentBp ?? 0) + 5000n) / 10000n
        : (promo.amount ?? 0n);
    if (promo.maxDiscount !== null) total = min(total, promo.maxDiscount);
    total = min(total, eligibleTotal);
    distribute(total, state.remaining, eligible).forEach((v, i) => (alloc[i] = v));
    item = total;
  }
  if (item + ship <= 0n) return null;
  alloc.forEach((v, i) => (state.remaining[i]! -= v));
  state.shipping -= ship;
  return {
    promotionId: promo.id,
    couponId: promo.couponId,
    name: promo.name,
    kind: promo.kind,
    ...(promo.tradeOnly ? { tradeOnly: true as const } : {}),
    itemDiscount: item,
    shippingDiscount: ship,
    allocations: lines.flatMap((l, i) => (alloc[i]! > 0n ? [{ variantId: l.variantId, amount: alloc[i]! }] : [])),
  };
}

const sum = (a: AppliedPromotion[]) => a.reduce((s, p) => s + p.itemDiscount + p.shippingDiscount, 0n);

export function matchesShippingGeography(rule: ShippingGeographyRule | null | undefined, destination?: DeliveryDestination) {
  if (!rule) return true;
  if (!destination || destination.version !== rule.version ||
    rule.excludeProvinceIds.includes(destination.provinceId) || rule.excludeCityIds.includes(destination.cityId)) return false;
  return (!rule.includeProvinceIds.length && !rule.includeCityIds.length) ||
    rule.includeProvinceIds.includes(destination.provinceId) || rule.includeCityIds.includes(destination.cityId);
}

export function explainPromotionRejection(
  candidate: EnginePromotion,
  input: Parameters<typeof evaluatePromotions>[0],
  subtotal: bigint,
): PromotionSimulationRejection {
  if (candidate.shippingMethodCode && candidate.shippingMethodCode !== input.shippingMethodCode) return 'SHIPPING_METHOD';
  if (!matchesShippingGeography(candidate.shippingGeography, input.destination)) return 'DESTINATION';
  if (candidate.minOrder !== null && subtotal < candidate.minOrder) return 'MIN_ORDER';
  if (candidate.maxOrder !== null && subtotal > candidate.maxOrder) return 'MAX_ORDER';
  const eligible = input.lines.filter(line => lineEligible(line, candidate.targets));
  if (eligible.length && candidate.shippingMinimumQuantity &&
    eligible.reduce((count, line) => count + line.quantity, 0) < candidate.shippingMinimumQuantity) return 'SHIPPING_QUANTITY';
  return applyOne(candidate, input.lines, { remaining: input.lines.map(gross), shipping: input.shipping }, subtotal)
    ? 'COMBINATION' : 'NOT_APPLICABLE';
}

export function evaluatePromotions(input: {
  lines: EngineLine[];
  shipping: bigint;
  shippingMethodCode?: string;
  destination?: DeliveryDestination;
  candidates: EnginePromotion[];
}): EngineResult {
  const { lines } = input;
  const orderValue = lines.reduce((s, l) => s + gross(l), 0n);
  const order = input.candidates.filter(p => (!p.shippingMethodCode || p.shippingMethodCode === input.shippingMethodCode) && matchesShippingGeography(p.shippingGeography, input.destination)).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1));
  const fresh = (): State => ({ remaining: lines.map(gross), shipping: input.shipping });

  const stackState = fresh();
  const stacked = order
    .filter((p) => p.stackable)
    .flatMap((p) => {
      const r = applyOne(p, lines, stackState, orderValue);
      return r ? [r] : [];
    });

  let best: AppliedPromotion[] = stacked;
  let bestTotal = sum(stacked);
  for (const p of order.filter((c) => !c.stackable)) {
    const r = applyOne(p, lines, fresh(), orderValue);
    if (r && r.itemDiscount + r.shippingDiscount > bestTotal) {
      best = [r];
      bestTotal = r.itemDiscount + r.shippingDiscount;
    }
  }
  const itemDiscount = best.reduce((s, p) => s + p.itemDiscount, 0n);
  const shippingDiscount = best.reduce((s, p) => s + p.shippingDiscount, 0n);
  return { applied: best, itemDiscount, shippingDiscount, totalDiscount: itemDiscount + shippingDiscount };
}

export function normalizeCouponCode(raw: string): string {
  const latin = raw
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  // Format characters (ZWNJ, RTL/LTR marks, BOM) are routinely inserted by Persian keyboards and pasted text.
  return latin.normalize('NFKC').toUpperCase().replace(/[\p{Cf}\s\-_]/gu, '');
}

export const COUPON_CODE_PATTERN = /^[A-Z0-9]{4,40}$/;
