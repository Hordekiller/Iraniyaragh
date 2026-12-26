/**
 * Pure, deterministic rectangular packing feasibility proof. This intentionally
 * uses one layer and guillotine free-rectangle partitioning; it never infers
 * stacking/load-bearing strength, compression, real carrier approval or
 * optimality. A failed search is not proof that no physical arrangement exists.
 * All dimensions are integer millimeters, weights are exact grams.
 */
export type PackingDimensions = { lengthMm: number; widthMm: number; heightMm: number };
export type PackingClass = 'STANDARD' | 'HEAVY' | 'LONG' | 'BULKY' | 'FRAGILE' | 'RESTRICTED' | 'FREIGHT_ONLY';
export type PackingSku = {
  sku: string;
  quantity: number;
  measurementStatus: 'VERIFIED' | 'UNVERIFIED';
  unitWeightGrams: number | null;
  dimensions: PackingDimensions | null;
  shippingClass: PackingClass | null;
  orientation: 'FIXED' | 'UPRIGHT_90' | 'ALL_ORTHOGONAL';
  stacking: 'SINGLE_LAYER_ONLY' | 'STACKING_ALLOWED';
  mixing: { kind: 'DEDICATED' } | { kind: 'SAME_GROUP'; group: string };
};

export type Packaging = {
  code: string;
  /** Usable inside space, after allowance for any required protective material. */
  inner: PackingDimensions;
  outer: PackingDimensions;
  tareGrams: number;
  maxGrossWeightGrams: number;
  allowedClasses: readonly PackingClass[];
  protectsFragile: boolean;
};

export type PackingPolicy = {
  allowedClasses: readonly PackingClass[];
  maxOuterDimensions: PackingDimensions;
  maxGrossWeightGrams: number;
  maxUnits: number;
  maxParcels: number;
  maxSearchSteps: number;
  /** MULTI_PARCEL_PLANNING is not a production fulfillment capability. */
  mode: 'SINGLE_PARCEL_ONLY' | 'MULTI_PARCEL_PLANNING';
};
export type PackingFailureReason =
  | 'EMPTY_ORDER' | 'INVALID_INPUT' | 'UNVERIFIED_SKU' | 'UNSUPPORTED_SKU'
  | 'INPUT_LIMIT_EXCEEDED' | 'NO_ELIGIBLE_PACKAGE' | 'NO_PACKAGE_FITS_ITEM'
  | 'SINGLE_PARCEL_UNPROVEN' | 'PARCEL_LIMIT_EXCEEDED' | 'PACKING_UNPROVEN'
  | 'SEARCH_BUDGET_EXCEEDED';
export type PackedPlacement = {
  sku: string; unitOrdinal: number; xMm: number; yMm: number; zMm: 0;
  dimensions: PackingDimensions;
};
export type PlannedParcel = {
  packageCode: string;
  outer: PackingDimensions;
  itemWeightGrams: bigint;
  tareGrams: bigint;
  grossWeightGrams: bigint;
  placements: PackedPlacement[];
};
export type PackingResult =
  | { ok: false; reason: PackingFailureReason; sku?: string; searchedSteps: number }
  | { ok: true; parcels: PlannedParcel[]; totalGrossWeightGrams: bigint;
      /** A true value explicitly blocks current single-shipment fulfillment. */
      requiresMultiParcelFulfillment: boolean; searchedSteps: number };

const CLASSES: readonly PackingClass[] = ['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY'];
const MAX_SKU_LINES = 100;
const MAX_PACKAGE_TYPES = 64;
const MAX_UNITS = 500;
const MAX_PARCELS = 100;
const MAX_SEARCH_STEPS = 100_000;

type VerifiedSku = PackingSku & {
  unitWeightGrams: number; dimensions: PackingDimensions; shippingClass: PackingClass;
};
type Unit = { item: VerifiedSku; ordinal: number; orientations: readonly PackingDimensions[] };
type Rectangle = { x: number; y: number; length: number; width: number };
type WorkingParcel = {
  packaging: Packaging;
  free: Rectangle[];
  placements: PackedPlacement[];
  itemWeight: bigint;
  group: string | null;
  dedicated: boolean;
};
class BudgetExceeded extends Error {}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function dimensionsValid(value: unknown): value is PackingDimensions {
  if (!value || typeof value !== 'object') return false;
  const d = value as PackingDimensions;
  return positive(d.lengthMm) && positive(d.widthMm) && positive(d.heightMm);
}
function fitsDimensions(item: PackingDimensions, available: PackingDimensions): boolean {
  return item.lengthMm <= available.lengthMm && item.widthMm <= available.widthMm && item.heightMm <= available.heightMm;
}
function classListValid(value: unknown): value is readonly PackingClass[] {
  return Array.isArray(value) && value.length > 0 && value.length <= CLASSES.length &&
    value.every((c: PackingClass) => CLASSES.includes(c)) && new Set(value).size === value.length;
}
function label(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    value.trim() === value && !/\p{Cc}/u.test(value);
}
function weight(value: number): bigint { return BigInt(value); }
function volume(d: PackingDimensions): bigint {
  return BigInt(d.lengthMm) * BigInt(d.widthMm) * BigInt(d.heightMm);
}
function compareBig(a: bigint, b: bigint): number { return a < b ? -1 : a > b ? 1 : 0; }
function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function longest(d: PackingDimensions): number { return Math.max(d.lengthMm, d.widthMm, d.heightMm); }
function orientations(item: VerifiedSku): PackingDimensions[] {
  const { lengthMm: l, widthMm: w, heightMm: h } = item.dimensions;
  const variants = item.orientation === 'FIXED' ? [[l, w, h]] :
    item.orientation === 'UPRIGHT_90' ? [[l, w, h], [w, l, h]] :
      [[l, w, h], [l, h, w], [w, l, h], [w, h, l], [h, l, w], [h, w, l]];
  return variants.filter((x, i) => variants.findIndex(y => y.every((v, j) => v === x[j])) === i)
    .map(([lengthMm, widthMm, heightMm]) => ({ lengthMm, widthMm, heightMm }));
}

function newParcel(pkg: Packaging): WorkingParcel {
  return {
    packaging: pkg, free: [{ x: 0, y: 0, length: pkg.inner.lengthMm, width: pkg.inner.widthMm }],
    placements: [], itemWeight: 0n, group: null, dedicated: false,
  };
}
function accepts(item: VerifiedSku, pkg: Packaging): boolean {
  return pkg.allowedClasses.includes(item.shippingClass) && (item.shippingClass !== 'FRAGILE' || pkg.protectsFragile);
}
function weightFits(itemWeight: bigint, pkg: Packaging, policy: PackingPolicy): boolean {
  const gross = itemWeight + weight(pkg.tareGrams);
  return gross <= weight(pkg.maxGrossWeightGrams) && gross <= weight(policy.maxGrossWeightGrams);
}

/** Prove a unit fits a disjoint, floor-level free rectangle. No positive-z placements are created. */
function place(unit: Unit, parcel: WorkingParcel, policy: PackingPolicy, spend: () => void): boolean {
  spend();
  const item = unit.item;
  if (!accepts(item, parcel.packaging) || !weightFits(parcel.itemWeight + weight(item.unitWeightGrams), parcel.packaging, policy)) return false;
  if (parcel.placements.length > 0 && (
    parcel.dedicated || item.mixing.kind === 'DEDICATED' ||
    item.mixing.group !== parcel.group
  )) return false;

  for (let i = 0; i < parcel.free.length; i++) {
    const rect = parcel.free[i];
    for (const d of unit.orientations) {
      spend();
      if (d.lengthMm > rect.length || d.widthMm > rect.width || d.heightMm > parcel.packaging.inner.heightMm) continue;
      parcel.placements.push({ sku: item.sku, unitOrdinal: unit.ordinal, xMm: rect.x, yMm: rect.y, zMm: 0, dimensions: { ...d } });
      parcel.itemWeight += weight(item.unitWeightGrams);
      parcel.dedicated = item.mixing.kind === 'DEDICATED';
      parcel.group = item.mixing.kind === 'SAME_GROUP' ? item.mixing.group : null;
      // Split into two disjoint rectangles: right across the full width,
      // and above the placed footprint across just its length. Coordinate
      // additions stay within the positive-safe-integer inner dimensions.
      parcel.free.splice(i, 1);
      const remainingLength = rect.length - d.lengthMm;
      const remainingWidth = rect.width - d.widthMm;
      if (remainingLength > 0) parcel.free.push({
        x: rect.x + d.lengthMm, y: rect.y, length: remainingLength, width: rect.width,
      });
      if (remainingWidth > 0) parcel.free.push({
        x: rect.x, y: rect.y + d.widthMm, length: d.lengthMm, width: remainingWidth,
      });
      return true;
    }
  }
  return false;
}

export function planRectangularPacking(
  skus: readonly PackingSku[],
  catalog: readonly Packaging[],
  policy: PackingPolicy,
): PackingResult {
  let searchedSteps = 0;
  const fail = (reason: PackingFailureReason, sku?: string): PackingResult => ({
    ok: false, reason, ...(sku === undefined ? {} : { sku }), searchedSteps,
  });
  const spend = () => {
    if (searchedSteps >= policy.maxSearchSteps) throw new BudgetExceeded();
    searchedSteps++;
  };
  if (!Array.isArray(skus) || !Array.isArray(catalog) || !policy ||
      !classListValid(policy.allowedClasses) || !dimensionsValid(policy.maxOuterDimensions) ||
      !positive(policy.maxGrossWeightGrams) || !positive(policy.maxUnits) || policy.maxUnits > MAX_UNITS ||
      !positive(policy.maxParcels) || policy.maxParcels > MAX_PARCELS ||
      !positive(policy.maxSearchSteps) || policy.maxSearchSteps > MAX_SEARCH_STEPS ||
      (policy.mode !== 'SINGLE_PARCEL_ONLY' && policy.mode !== 'MULTI_PARCEL_PLANNING')) return fail('INVALID_INPUT');
  if (skus.length === 0) return fail('EMPTY_ORDER');
  if (skus.length > MAX_SKU_LINES || catalog.length > MAX_PACKAGE_TYPES) return fail('INPUT_LIMIT_EXCEEDED');
  const verified: VerifiedSku[] = [];
  const skuSet = new Set<string>();
  let totalUnits = 0n;
  for (const item of skus) {
    if (!item || !label(item.sku) || skuSet.has(item.sku) || !positive(item.quantity)) return fail('INVALID_INPUT');
    skuSet.add(item.sku);
    totalUnits += BigInt(item.quantity);
    if (totalUnits > BigInt(policy.maxUnits)) return fail('INPUT_LIMIT_EXCEEDED', item.sku);
    if (item.measurementStatus !== 'VERIFIED' || item.unitWeightGrams === null ||
        item.dimensions === null || item.shippingClass === null) return fail('UNVERIFIED_SKU', item.sku);
    if (!positive(item.unitWeightGrams) || !dimensionsValid(item.dimensions) || !CLASSES.includes(item.shippingClass) ||
        (item.orientation !== 'FIXED' && item.orientation !== 'UPRIGHT_90' && item.orientation !== 'ALL_ORTHOGONAL') ||
        (item.stacking !== 'SINGLE_LAYER_ONLY' && item.stacking !== 'STACKING_ALLOWED') ||
        !item.mixing || (item.mixing.kind !== 'DEDICATED' &&
          (item.mixing.kind !== 'SAME_GROUP' || !label(item.mixing.group)))) return fail('INVALID_INPUT', item.sku);
    // Restricted goods need dedicated verified transport rules; not invented here.
    if (item.shippingClass === 'RESTRICTED' || !policy.allowedClasses.includes(item.shippingClass) ||
        (item.shippingClass === 'FRAGILE' && item.mixing.kind !== 'DEDICATED')) return fail('UNSUPPORTED_SKU', item.sku);
    verified.push(item as VerifiedSku);
  }
  const packages = new Set<string>();
  for (const pkg of catalog) {
    if (!pkg || !label(pkg.code) || packages.has(pkg.code) ||
        !dimensionsValid(pkg.inner) || !dimensionsValid(pkg.outer) || !fitsDimensions(pkg.inner, pkg.outer) ||
        !positive(pkg.tareGrams) || !positive(pkg.maxGrossWeightGrams) ||
        pkg.tareGrams >= pkg.maxGrossWeightGrams ||
        !classListValid(pkg.allowedClasses) || typeof pkg.protectsFragile !== 'boolean') return fail('INVALID_INPUT');
    packages.add(pkg.code);
  }
  const eligible = catalog.filter(pkg => fitsDimensions(pkg.outer, policy.maxOuterDimensions) &&
      pkg.tareGrams < policy.maxGrossWeightGrams)
    .slice().sort((a, b) => compareBig(volume(a.outer), volume(b.outer)) ||
      a.tareGrams - b.tareGrams || compareText(a.code, b.code));
  if (eligible.length === 0) return fail('NO_ELIGIBLE_PACKAGE');

  verified.sort((a, b) => longest(b.dimensions) - longest(a.dimensions) ||
    compareBig(volume(b.dimensions), volume(a.dimensions)) ||
    b.unitWeightGrams - a.unitWeightGrams || compareText(a.sku, b.sku));
  const units: Unit[] = [];
  try {
    // Preflight each SKU before expanding quantity. This distinguishes obvious
    // oversize/weight from a failed conservative arrangement search.
    for (const item of verified) {
      const rotations = orientations(item);
      const representative = { item, ordinal: 1, orientations: rotations };
      const candidates = eligible.filter(pkg => accepts(item, pkg));
      if (candidates.length === 0) return fail('NO_ELIGIBLE_PACKAGE', item.sku);
      if (!candidates.some(pkg => place(representative, newParcel(pkg), policy, spend))) {
        return fail('NO_PACKAGE_FITS_ITEM', item.sku);
      }
      for (let ordinal = 1; ordinal <= item.quantity; ordinal++) units.push({ item, ordinal, orientations: rotations });
    }

    const success = (working: WorkingParcel[]): PackingResult => {
      const parcels: PlannedParcel[] = working.map(parcel => ({
        packageCode: parcel.packaging.code, outer: { ...parcel.packaging.outer },
        itemWeightGrams: parcel.itemWeight, tareGrams: weight(parcel.packaging.tareGrams),
        grossWeightGrams: parcel.itemWeight + weight(parcel.packaging.tareGrams),
        placements: parcel.placements,
      }));
      return {
        ok: true, parcels, totalGrossWeightGrams: parcels.reduce((sum, p) => sum + p.grossWeightGrams, 0n),
        requiresMultiParcelFulfillment: parcels.length > 1, searchedSteps,
      };
    };
    // Always try a single approved box before considering optional multi-parcel
    // planning: the current fulfillment model supports only one shipment.
    for (const pkg of eligible) {
      const candidate = newParcel(pkg);
      if (units.every(unit => place(unit, candidate, policy, spend))) return success([candidate]);
    }
    if (policy.mode === 'SINGLE_PARCEL_ONLY') return fail('SINGLE_PARCEL_UNPROVEN');

    const planned: WorkingParcel[] = [];
    for (const unit of units) {
      if (planned.some(parcel => place(unit, parcel, policy, spend))) continue;
      if (planned.length >= policy.maxParcels) return fail('PARCEL_LIMIT_EXCEEDED');
      let next: WorkingParcel | undefined;
      for (const pkg of eligible) {
        const candidate = newParcel(pkg);
        if (place(unit, candidate, policy, spend)) {
          next = candidate;
          break;
        }
      }
      if (!next) return fail('PACKING_UNPROVEN', unit.item.sku);
      planned.push(next);
    }
    return success(planned);
  } catch (error) {
    if (error instanceof BudgetExceeded) return fail('SEARCH_BUDGET_EXCEEDED');
    throw error;
  }
}
