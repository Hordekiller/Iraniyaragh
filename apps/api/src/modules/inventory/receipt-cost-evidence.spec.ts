import { describe, expect, it } from 'vitest';
import { classifyReceiptCostEvidence, type ReceiptCostEvidenceInput } from './receipt-cost-evidence';

function fixture(): ReceiptCostEvidenceInput {
  return {
    id: 'movement-1', type: 'RECEIPT', warehouseId: 'warehouse-1', locationId: 'location-1',
    variantId: 'variant-1', quantity: 3, beforeOnHand: 5, afterOnHand: 8,
    referenceType: 'PurchaseReceiptLine', referenceId: 'line-1',
    purchaseReceiptLine: {
      id: 'line-1', receiptId: 'receipt-1', purchaseOrderItemId: 'item-1',
      locationId: 'location-1', quantity: 3, movementId: 'movement-1',
      location: { warehouseId: 'warehouse-1' },
      receipt: { id: 'receipt-1', purchaseOrderId: 'order-1', warehouseId: 'warehouse-1' },
      purchaseOrderItem: {
        id: 'item-1', purchaseOrderId: 'order-1', variantId: 'variant-1',
        orderedQty: 5, receivedQty: 3, unitCost: 9_007_199_254_740_993n,
        purchaseOrder: { id: 'order-1', warehouseId: 'warehouse-1', status: 'PARTIALLY_RECEIVED' },
      },
    },
  };
}

describe('purchase receipt cost evidence (not valuation)', () => {
  it('keeps recorded purchase IRR exact beyond safe Number precision', () => {
    expect(classifyReceiptCostEvidence(fixture())).toEqual({
      status: 'PURCHASE_RECEIPT_COST_RECORDED',
      movementId: 'movement-1', receiptLineId: 'line-1', purchaseOrderItemId: 'item-1',
      quantity: 3, recordedUnitCostIrr: 9_007_199_254_740_993n,
      recordedLineCostIrr: 27_021_597_764_222_979n,
    });
  });
  it('does not confuse the line quantity with the cumulative order receipt quantity', () => {
    const movement = fixture();
    const item = movement.purchaseReceiptLine!.purchaseOrderItem;
    item.receivedQty = 5;
    item.purchaseOrder.status = 'RECEIVED';
    expect(classifyReceiptCostEvidence(movement)).toMatchObject({
      status: 'PURCHASE_RECEIPT_COST_RECORDED', quantity: 3,
    });
  });
  it.each(['SALE', 'TRANSFER_IN', 'TRANSFER_OUT', 'RETURN_IN', 'RETURN_OUT',
    'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'STOCKTAKE', 'RESERVATION', 'RELEASE'] as const)(
    'does not assign an acquisition cost to %s', type => {
      expect(classifyReceiptCostEvidence({ ...fixture(), type })).toEqual({
        status: 'EVIDENCE_REQUIRED', reason: 'NON_PURCHASE_RECEIPT',
      });
    },
  );
  it('does not infer costs on unlinked receipt or missing relationship', () => {
    expect(classifyReceiptCostEvidence({ ...fixture(), referenceType: null })).toEqual({
      status: 'EVIDENCE_REQUIRED', reason: 'NON_PURCHASE_RECEIPT',
    });
    expect(classifyReceiptCostEvidence({ ...fixture(), purchaseReceiptLine: null })).toEqual({
      status: 'EVIDENCE_REQUIRED', reason: 'MISSING_RECEIPT_LINE',
    });
  });
  const corruptions: [string, (movement: ReceiptCostEvidenceInput) => void][] = [
    ['wrong reference', m => { m.referenceId = 'other'; }],
    ['wrong movement', m => { m.purchaseReceiptLine!.movementId = 'other'; }],
    ['wrong location', m => { m.purchaseReceiptLine!.locationId = 'other'; }],
    ['location belongs to another warehouse', m => { m.purchaseReceiptLine!.location.warehouseId = 'other'; }],
    ['completed order with incomplete item', m => { m.purchaseReceiptLine!.purchaseOrderItem.purchaseOrder.status = 'RECEIVED'; }],
    ['wrong receipt warehouse', m => { m.purchaseReceiptLine!.receipt.warehouseId = 'other'; }],
    ['wrong PO warehouse', m => { m.purchaseReceiptLine!.purchaseOrderItem.purchaseOrder.warehouseId = 'other'; }],
    ['wrong variant', m => { m.purchaseReceiptLine!.purchaseOrderItem.variantId = 'other'; }],
    ['wrong receipt id', m => { m.purchaseReceiptLine!.receiptId = 'other'; }],
    ['wrong item id', m => { m.purchaseReceiptLine!.purchaseOrderItemId = 'other'; }],
    ['receipt belongs to another PO', m => { m.purchaseReceiptLine!.receipt.purchaseOrderId = 'other'; }],
    ['item belongs to another PO', m => { m.purchaseReceiptLine!.purchaseOrderItem.purchaseOrder.id = 'other'; }],
    ['unapproved PO', m => { m.purchaseReceiptLine!.purchaseOrderItem.purchaseOrder.status = 'DRAFT'; }],
    ['wrong receipt quantity', m => { m.purchaseReceiptLine!.quantity = 4; }],
    ['receipt exceeds cumulative quantity', m => { m.purchaseReceiptLine!.purchaseOrderItem.receivedQty = 2; }],
    ['cumulative quantity exceeds order', m => { m.purchaseReceiptLine!.purchaseOrderItem.receivedQty = 6; }],
    ['incorrect balance delta', m => { m.afterOnHand = 9; }],
    ['negative opening balance', m => { m.beforeOnHand = -1; }],
    ['fractional movement', m => { m.quantity = 1.5; }],
    ['zero movement', m => { m.quantity = 0; }],
  ];
  it.each(corruptions)('requires evidence for %s', (_name, corrupt) => {
    const movement = fixture();
    corrupt(movement);
    expect(classifyReceiptCostEvidence(movement)).toEqual({
      status: 'EVIDENCE_REQUIRED', reason: 'INCONSISTENT_RECEIPT',
    });
  });
  it.each([0n, -1n, 9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n])(
    'does not represent invalid or overflowing cost %s as zero', unitCost => {
      const movement = fixture();
      movement.purchaseReceiptLine!.purchaseOrderItem.unitCost = unitCost;
      expect(classifyReceiptCostEvidence(movement)).toEqual({
        status: 'EVIDENCE_REQUIRED', reason: 'INVALID_COST',
      });
    },
  );
});
