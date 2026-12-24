import { BadRequestException } from '@nestjs/common';
import type { ShippingClass, VariantLogisticsMeasurement } from '@iranyaragh/contracts';

type LogisticsInput = {
  weightGrams?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  shippingClass?: ShippingClass | null;
  verifyLogistics?: boolean;
};

export type LogisticsRow = Omit<LogisticsInput, 'verifyLogistics'> & {
  logisticsMeasuredAt?: Date | null;
};
const classes = ['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY'] as const;
const mmFields = ['lengthMm', 'widthMm', 'heightMm'] as const;
const cmFields = ['lengthCm', 'widthCm', 'heightCm'] as const;

function positiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
}
function legacyMm(value: number | null | undefined): number | null {
  return positiveInt(value) && value <= 214748364 ? value * 10 : null;
}
function invalid(message: string): never {
  throw new BadRequestException({ code: 'INVALID_REQUEST', message });
}

/** Only an explicit complete operator measurement may establish verified evidence. */
export function logisticsUpdate(input: LogisticsInput, now: Date, current?: LogisticsRow) {
  const hasLegacy = cmFields.some(field => input[field] !== undefined);
  const hasExact = mmFields.some(field => input[field] !== undefined);
  if (hasLegacy && (hasExact || input.verifyLogistics === true)) {
    invalid('Legacy centimeters cannot be combined with measured millimeters or verification.');
  }
  for (const field of mmFields) {
    if (input[field] !== null && input[field] !== undefined && !positiveInt(input[field])) {
      invalid('Measured dimensions must be positive integer millimeters.');
    }
  }
  if (input.shippingClass !== null && input.shippingClass !== undefined && !classes.includes(input.shippingClass)) {
    invalid('Unknown shipping class.');
  }
  if (input.verifyLogistics !== undefined && typeof input.verifyLogistics !== 'boolean') {
    invalid('Verification must be a boolean.');
  }
  if (input.verifyLogistics === true &&
      (!positiveInt(input.weightGrams) || mmFields.some(field => !positiveInt(input[field])) ||
        input.shippingClass === null || input.shippingClass === undefined)) {
    invalid('Verification requires net weight, all three exact dimensions and shipping class.');
  }
  // A legacy row may not yet have canonical mm. Clearing its exact measurement
  // must also clear the old cm value, otherwise an unverified projection resurfaces.
  return {
    ...(input.lengthMm === null && current?.lengthMm === null ? { lengthCm: null } : {}),
    ...(input.widthMm === null && current?.widthMm === null ? { widthCm: null } : {}),
    ...(input.heightMm === null && current?.heightMm === null ? { heightCm: null } : {}),
    ...(input.lengthMm === undefined ? {} : { lengthMm: input.lengthMm }),
    ...(input.widthMm === undefined ? {} : { widthMm: input.widthMm }),
    ...(input.heightMm === undefined ? {} : { heightMm: input.heightMm }),
    ...(input.shippingClass === undefined ? {} : { shippingClass: input.shippingClass }),
    ...(input.verifyLogistics === true ? { logisticsMeasuredAt: now } :
      input.verifyLogistics === false ? { logisticsMeasuredAt: null } : {}),
  };
}

/** Legacy values may be shown for measurement assistance, never treated as verified. */
export function logisticsView(row: LogisticsRow): VariantLogisticsMeasurement | undefined {
  // Partial legacy or mocked DTOs omit the new fields; do not pretend evidence exists.
  if (!('logisticsMeasuredAt' in row)) return undefined;
  const lengthMm = row.lengthMm ?? legacyMm(row.lengthCm);
  const widthMm = row.widthMm ?? legacyMm(row.widthCm);
  const heightMm = row.heightMm ?? legacyMm(row.heightCm);
  const verified = row.logisticsMeasuredAt instanceof Date && positiveInt(row.weightGrams) &&
    positiveInt(row.lengthMm) && positiveInt(row.widthMm) && positiveInt(row.heightMm) &&
    row.shippingClass != null;
  return { lengthMm, widthMm, heightMm, shippingClass: row.shippingClass ?? null,
    measurementStatus: verified ? 'VERIFIED' : 'UNVERIFIED',
    measuredAt: verified ? row.logisticsMeasuredAt!.toISOString() : null };
}

export function touchesLogistics(input: LogisticsInput): boolean {
  return input.weightGrams !== undefined || input.shippingClass !== undefined || input.verifyLogistics !== undefined ||
    [...mmFields, ...cmFields].some(field => input[field] !== undefined);
}
