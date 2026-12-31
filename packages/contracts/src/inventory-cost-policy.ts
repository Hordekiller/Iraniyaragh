import type { ApiSuccess } from './api';

export type InventoryCostMethod = 'FIFO' | 'MOVING_WEIGHTED_AVERAGE';
export type InventoryCostPolicy = {
  id: string;
  version: number;
  method: InventoryCostMethod | null;
  createdAt: string;
};
export type InventoryCostPolicyUpdate = {
  method: InventoryCostMethod | null;
  expectedVersion: number | null;
  reason: string;
};
export type InventoryCostPolicyState = {
  policy: InventoryCostPolicy | null;
  valuationEnabled: false;
  activationGate: 'COST_LEDGER_ACCEPTANCE_REQUIRED';
  missingCostTreatment: 'REQUIRE_EVIDENCE';
};
export type InventoryCostPolicyResponse = ApiSuccess<InventoryCostPolicyState>;

/** Private, bounded, read-only evidence; not the accounting value of the warehouse. */
export type InventoryCostCoverageItem = {
  balanceId: string;
  locationId: string;
  locationCode: string;
  variantId: string;
  sku: string;
  productName: string;
  inventoryUnit: string;
  onHand: number;
  knownQuantity: number;
  unvaluedQuantity: number;
  status: 'POSTED_CURRENT' | 'VERIFIED_PREVIEW' | 'EVIDENCE_REQUIRED';
  remainingIrr: string | null;
  method: InventoryCostMethod | null;
  policyVersion: number | null;
  reason: string | null;
};

export type InventoryCostCoverage = {
  scope: { warehouseId: string; variantId: string | null };
  valuationEnabled: false;
  currency: 'IRR';
  snapshotAt: string;
  /** Amounts are page subtotals for disclosed amounts only; null means no known amount. */
  postedPageSubtotalIrr: string | null;
  previewPageSubtotalIrr: string | null;
  evidenceRequiredPageCount: number;
  items: InventoryCostCoverageItem[];
  nextAfterBalanceId: string | null;
};
export type InventoryCostCoverageResponse = ApiSuccess<InventoryCostCoverage>;
