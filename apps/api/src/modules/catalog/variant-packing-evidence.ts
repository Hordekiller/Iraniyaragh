import { BadRequestException } from '@nestjs/common';
import type {
  FactoryPackEvidence, FactoryCartonEvidence, FactoryPackageMeasurement,
  SkuPackingOrientation, SkuPackingStacking, SkuPackingMixing, SkuPackingHandling,
  VariantPackingUpdate, VariantPackingEvidence,
} from '@iranyaragh/contracts';
import { logisticsView, type LogisticsRow } from './variant-logistics';

/** SKU-level factory measurements, separate from reusable outbound box catalog data. */
export type PackingRow = LogisticsRow & {
  inventoryUnit?: string;
  factoryPackUnits?: number | null;
  factoryPackGrossGrams?: number | null;
  factoryPackLengthMm?: number | null;
  factoryPackWidthMm?: number | null;
  factoryPackHeightMm?: number | null;
  cartonUnits?: number | null;
  cartonGrossGrams?: number | null;
  cartonLengthMm?: number | null;
  cartonWidthMm?: number | null;
  cartonHeightMm?: number | null;
  cartonContainsFactoryPacks?: boolean | null;
  packingOrientation?: SkuPackingOrientation | null;
  packingStacking?: SkuPackingStacking | null;
  packingMixing?: SkuPackingMixing | null;
  packingCompatibilityGroup?: string | null;
  packingMeasuredAt?: Date | null;
};
const orientations = ['FIXED', 'UPRIGHT_90', 'ALL_ORTHOGONAL'] as const;
const stacking = ['SINGLE_LAYER_ONLY', 'STACKING_ALLOWED'] as const;
const mixing = ['DEDICATED', 'SAME_GROUP'] as const;
const groupPattern = /^[A-Za-z0-9._:-]{1,128}$/u;

function invalid(message: string): never {
  throw new BadRequestException({ code: 'INVALID_REQUEST', message });
}
function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
}
function exactKeys(value: unknown, keys: readonly string[]): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function date(value: unknown): value is Date { return value instanceof Date && Number.isFinite(value.getTime()); }
function validMeasurement(value: FactoryPackageMeasurement): boolean {
  return exactKeys(value, ['grossGrams', 'lengthMm', 'widthMm', 'heightMm']) &&
    positive(value.grossGrams) && positive(value.lengthMm) && positive(value.widthMm) && positive(value.heightMm);
}
function validatePackage(value: FactoryPackEvidence | FactoryCartonEvidence, carton: boolean) {
  if (!exactKeys(value, carton ? ['units', 'measurement', 'containsFactoryPacks'] : ['units', 'measurement']) ||
      !positive(value.units) || (value.measurement !== null && !validMeasurement(value.measurement))) {
    invalid('Factory units must be positive integers; gross and all outer dimensions must be supplied together or unknown.');
  }
}
function validHandling(value: SkuPackingHandling): boolean {
  return exactKeys(value, ['orientation', 'stacking', 'mixing', 'compatibilityGroup']) &&
    orientations.includes(value.orientation) && stacking.includes(value.stacking) && mixing.includes(value.mixing) &&
    (value.mixing === 'DEDICATED' ? value.compatibilityGroup === null :
      typeof value.compatibilityGroup === 'string' && groupPattern.test(value.compatibilityGroup));
}

/**
 * Full replacement of the explicitly provided groups. Unknown stays null.
 * Attestation is a separate action against current verified unit measurements;
 * it never changes the inventory unit or asserts a carrier will accept a parcel.
 */
export function packingEvidenceUpdate(
  input: VariantPackingUpdate | undefined,
  current: PackingRow,
  now: Date,
  touchesUnitLogistics: boolean,
) {
  if (input === undefined) return {};
  if (!exactKeys(input, ['factoryPack', 'carton', 'handling', 'verify']) || typeof input.verify !== 'boolean') {
    invalid('Specify factory pack, carton, handling and verification explicitly; unknown groups must be null.');
  }
  const { factoryPack, carton, handling } = input;
  if (factoryPack !== null) validatePackage(factoryPack, false);
  if (carton !== null) {
    validatePackage(carton, true);
    if (carton.containsFactoryPacks !== null && typeof carton.containsFactoryPacks !== 'boolean') {
      invalid('Carton pack nesting must be explicit or unknown.');
    }
    if (carton.containsFactoryPacks === true) {
      if (factoryPack === null || carton.units < factoryPack.units || carton.units % factoryPack.units !== 0) {
        invalid('A carton containing factory packs must contain a whole number of the known packs.');
      }
      if (factoryPack.measurement !== null && carton.measurement !== null &&
          BigInt(carton.measurement.grossGrams) < BigInt(carton.units / factoryPack.units) * BigInt(factoryPack.measurement.grossGrams)) {
        invalid('Carton gross weight cannot be less than the measured gross weight of its whole factory packs.');
      }
    }
  }
  if (handling !== null && !validHandling(handling)) invalid('Specify valid orientation, stacking, and dedicated or same-group handling.');
  if (current.inventoryUnit !== 'PIECE' && (factoryPack !== null || carton !== null || handling !== null || input.verify)) {
    invalid('Factory packaging quantities apply only to PIECE inventory units.');
  }
  if (input.verify) {
    if (touchesUnitLogistics || logisticsView(current)?.measurementStatus !== 'VERIFIED' ||
        !date(current.logisticsMeasuredAt) || !date(now) || now < current.logisticsMeasuredAt ||
        !positive(current.weightGrams) || handling === null) {
      invalid('Verify current piece measurements and complete handling first, without changing unit measurements in the same request.');
    }
    if (current.shippingClass === 'FRAGILE' && handling.mixing !== 'DEDICATED') {
      invalid('Fragile SKU evidence must explicitly require dedicated packing.');
    }
    const unitWeight = BigInt(current.weightGrams);
    for (const pack of [factoryPack, carton]) {
      if (pack?.measurement && BigInt(pack.measurement.grossGrams) < BigInt(pack.units) * unitWeight) {
        invalid('Measured package gross weight cannot be less than the known net weight of its contents.');
      }
    }
  }

  return {
    factoryPackUnits: factoryPack?.units ?? null,
    factoryPackGrossGrams: factoryPack?.measurement?.grossGrams ?? null,
    factoryPackLengthMm: factoryPack?.measurement?.lengthMm ?? null,
    factoryPackWidthMm: factoryPack?.measurement?.widthMm ?? null,
    factoryPackHeightMm: factoryPack?.measurement?.heightMm ?? null,
    cartonUnits: carton?.units ?? null,
    cartonGrossGrams: carton?.measurement?.grossGrams ?? null,
    cartonLengthMm: carton?.measurement?.lengthMm ?? null,
    cartonWidthMm: carton?.measurement?.widthMm ?? null,
    cartonHeightMm: carton?.measurement?.heightMm ?? null,
    cartonContainsFactoryPacks: carton?.containsFactoryPacks ?? null,
    packingOrientation: handling?.orientation ?? null,
    packingStacking: handling?.stacking ?? null,
    packingMixing: handling?.mixing ?? null,
    packingCompatibilityGroup: handling?.compatibilityGroup ?? null,
    packingMeasuredAt: input.verify ? now : null,
  };
}

function packageView(units: number | null | undefined, grossGrams: number | null | undefined,
  lengthMm: number | null | undefined, widthMm: number | null | undefined, heightMm: number | null | undefined): FactoryPackEvidence | null {
  if (!positive(units)) return null;
  const measurement = positive(grossGrams) && positive(lengthMm) && positive(widthMm) && positive(heightMm) ?
    { grossGrams, lengthMm, widthMm, heightMm } : null;
  return { units, measurement };
}

export function packingEvidenceView(row: PackingRow): VariantPackingEvidence | undefined {
  // Mock/legacy partial rows lack the new fields; never fabricate verification.
  if (!('packingMeasuredAt' in row)) return undefined;
  const factoryPack = packageView(row.factoryPackUnits, row.factoryPackGrossGrams, row.factoryPackLengthMm, row.factoryPackWidthMm, row.factoryPackHeightMm);
  const cartonPack = packageView(row.cartonUnits, row.cartonGrossGrams, row.cartonLengthMm, row.cartonWidthMm, row.cartonHeightMm);
  const carton = cartonPack ? { ...cartonPack, containsFactoryPacks: row.cartonContainsFactoryPacks ?? null } : null;
  const candidate = row.packingOrientation && row.packingStacking && row.packingMixing ? {
    orientation: row.packingOrientation, stacking: row.packingStacking, mixing: row.packingMixing,
    compatibilityGroup: row.packingCompatibilityGroup ?? null,
  } : null;
  const handling = candidate && validHandling(candidate) ? candidate : null;
  const verified = row.inventoryUnit === 'PIECE' && logisticsView(row)?.measurementStatus === 'VERIFIED' &&
    date(row.logisticsMeasuredAt) && date(row.packingMeasuredAt) && row.packingMeasuredAt >= row.logisticsMeasuredAt &&
    handling !== null;
  return {
    factoryPack, carton, handling,
    measurementStatus: verified ? 'VERIFIED' : 'UNVERIFIED',
    measuredAt: verified ? row.packingMeasuredAt!.toISOString() : null,
  };
}
