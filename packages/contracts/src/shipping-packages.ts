import type { ShippingClass } from './catalog';

export type ShippingPackageRevisionStatus = 'DRAFT' | 'APPROVED' | 'RETIRED';
export type ShippingPackageMeasurements = {
  title: string;
  emptyWeightGrams: number;
  innerLengthMm: number;
  innerWidthMm: number;
  innerHeightMm: number;
  outerLengthMm: number;
  outerWidthMm: number;
  outerHeightMm: number;
  maxGrossWeightGrams: number;
  allowedClasses: ShippingClass[];
  protectsFragile: boolean;
  costRial: string | null;
  measuredAt: string;
};
export type ShippingPackageDraftInput = ShippingPackageMeasurements & {
  expectedRevision: number | null;
  reason: string;
  /** Required exactly when cost is known; use an internal non-sensitive reference. */
  costEvidenceReference: string | null;
};
export type ShippingPackageStatusInput = { expectedRevision: number; reason: string };
export type ShippingPackageRecord = ShippingPackageMeasurements & {
  id: string;
  code: string;
  revision: number;
  status: ShippingPackageRevisionStatus;
  createdAt: string;
  physicalApproved: boolean;
  costKnown: boolean;
  /** This preparation-only API cannot activate any packages in checkout. */
  quoteEligible: false;
};
/** Private staff detail evidence only; never included in public or list projection. */
export type ShippingPackageDetail = ShippingPackageRecord & {
  evidenceTracked: boolean;
  costEvidenceReference: string | null;
  recordedReason: string;
  recordedActorId: string;
};
export type ShippingPackageResponse = { data: { package: ShippingPackageDetail } };
export type ShippingPackageCommandResponse = { data: { package: ShippingPackageRecord } };
export type ShippingPackagesResponse = { data: { items: ShippingPackageRecord[]; nextAfterCode: string | null } };
