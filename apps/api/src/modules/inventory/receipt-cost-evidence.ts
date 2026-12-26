import type {
  InventoryMovement,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseReceipt,
  PurchaseReceiptLine,
} from '@prisma/client';

/**
 * Read-only evidence primitive for #422. A purchase receipt line is evidence
 * of an acquisition at the recorded PO unit cost, not of current stock value.
 * No catalog cost, fallback zero, inferred opening costs or financial writes.
 *
 * Inputs must be loaded from the same database snapshot, through the relations
 * of the movement and receipt. This primitive is not an authorization boundary.
 * Do not expose it until the reports/pricing permission policy is approved.
 */
export type ReceiptCostEvidenceInput = Pick<
  InventoryMovement,
  'id' | 'type' | 'warehouseId' | 'locationId' | 'variantId' | 'quantity' |
  'beforeOnHand' | 'afterOnHand' | 'referenceType' | 'referenceId'
> & {
  purchaseReceiptLine: (Pick<
    PurchaseReceiptLine,
    'id' | 'receiptId' | 'purchaseOrderItemId' | 'locationId' | 'quantity' | 'movementId'
  > & {
    location: { warehouseId: string };
    receipt: Pick<PurchaseReceipt, 'id' | 'purchaseOrderId' | 'warehouseId'>;
    purchaseOrderItem: Pick<
      PurchaseOrderItem,
      'id' | 'purchaseOrderId' | 'variantId' | 'orderedQty' | 'receivedQty' | 'unitCost'
    > & {
      purchaseOrder: Pick<PurchaseOrder, 'id' | 'warehouseId' | 'status'>;
    };
  }) | null;
};

export type ReceiptCostEvidence =
  | {
      status: 'EVIDENCE_REQUIRED';
      reason: 'NON_PURCHASE_RECEIPT' | 'MISSING_RECEIPT_LINE' | 'INCONSISTENT_RECEIPT' | 'INVALID_COST';
    }
  | {
      status: 'PURCHASE_RECEIPT_COST_RECORDED';
      movementId: string;
      receiptLineId: string;
      purchaseOrderItemId: string;
      quantity: number;
      recordedUnitCostIrr: bigint;
      recordedLineCostIrr: bigint;
    };

const MAX_I64 = 9_223_372_036_854_775_807n;
const validQuantity = (value: number) => Number.isSafeInteger(value) && value > 0;
const validBalance = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function classifyReceiptCostEvidence(movement: ReceiptCostEvidenceInput): ReceiptCostEvidence {
  if (movement.type !== 'RECEIPT' || movement.referenceType !== 'PurchaseReceiptLine') {
    return { status: 'EVIDENCE_REQUIRED', reason: 'NON_PURCHASE_RECEIPT' };
  }
  const line = movement.purchaseReceiptLine;
  if (!line) return { status: 'EVIDENCE_REQUIRED', reason: 'MISSING_RECEIPT_LINE' };

  const item = line.purchaseOrderItem;
  const receipt = line.receipt;
  const order = item.purchaseOrder;
  if (
    movement.referenceId !== line.id ||
    movement.id !== line.movementId ||
    movement.locationId !== line.locationId ||
    movement.warehouseId !== line.location.warehouseId ||
    movement.warehouseId !== receipt.warehouseId ||
    movement.warehouseId !== order.warehouseId ||
    movement.variantId !== item.variantId ||
    line.receiptId !== receipt.id ||
    line.purchaseOrderItemId !== item.id ||
    receipt.purchaseOrderId !== item.purchaseOrderId ||
    order.id !== item.purchaseOrderId ||
    (order.status !== 'RECEIVED' && order.status !== 'PARTIALLY_RECEIVED') ||
    !validQuantity(movement.quantity) ||
    line.quantity !== movement.quantity ||
    !validQuantity(item.orderedQty) ||
    !validQuantity(item.receivedQty) ||
    item.receivedQty > item.orderedQty ||
    (order.status === 'RECEIVED' && item.receivedQty !== item.orderedQty) ||
    line.quantity > item.receivedQty ||
    !validBalance(movement.beforeOnHand) ||
    !validBalance(movement.afterOnHand) ||
    movement.afterOnHand - movement.beforeOnHand !== movement.quantity
  ) {
    return { status: 'EVIDENCE_REQUIRED', reason: 'INCONSISTENT_RECEIPT' };
  }
  if (typeof item.unitCost !== 'bigint' || item.unitCost <= 0n || item.unitCost > MAX_I64) {
    return { status: 'EVIDENCE_REQUIRED', reason: 'INVALID_COST' };
  }
  const recordedLineCostIrr = item.unitCost * BigInt(line.quantity);
  if (recordedLineCostIrr > MAX_I64) {
    return { status: 'EVIDENCE_REQUIRED', reason: 'INVALID_COST' };
  }
  return {
    status: 'PURCHASE_RECEIPT_COST_RECORDED',
    movementId: movement.id,
    receiptLineId: line.id,
    purchaseOrderItemId: item.id,
    quantity: line.quantity,
    recordedUnitCostIrr: item.unitCost,
    recordedLineCostIrr,
  };
}
