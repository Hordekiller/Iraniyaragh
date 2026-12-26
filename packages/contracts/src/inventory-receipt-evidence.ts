import type { InventoryMovementType } from './inventory';

export type ReceiptEvidenceReason = 'NON_PURCHASE_RECEIPT' | 'MISSING_RECEIPT_LINE' | 'INCONSISTENT_RECEIPT' | 'INVALID_COST';
export type ReceiptEvidencePageRequest = {
  warehouseId: string;
  variantId: string;
  locationId?: string;
  /** Canonical UTC timestamp, inclusive. */
  from: string;
  /** Canonical UTC timestamp, exclusive; at most 31 days after from. */
  toExclusive: string;
  limit?: number;
  offset?: number;
};
export type ReceiptEvidencePage = {
  valuationEnabled: false;
  source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE';
  scope: { warehouseId: string; variantId: string; locationId: string | null; from: string; toExclusive: string };
  limit: number;
  offset: number;
  hasMore: boolean;
  recordedPageCount: number;
  evidenceRequiredPageCount: number;
  items: {
    movementId: string;
    movementType: InventoryMovementType;
    createdAt: string;
    status: 'PURCHASE_RECEIPT_COST_RECORDED' | 'EVIDENCE_REQUIRED';
    reason: ReceiptEvidenceReason | null;
  }[];
};
export type ReceiptEvidencePageResponse = { data: ReceiptEvidencePage };
