import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { currentCostBlockers, readReceiptEvidencePage, type ReceiptEvidencePageQuery } from './receipt-cost-evidence-page';

const principal = {
  authenticationLevel: 'STAFF_MFA' as const,
  permissions: new Set(['reports.read', 'inventory.read', 'pricing.read']),
};
const query: ReceiptEvidencePageQuery = {
  warehouseId: 'warehouse-1', variantId: 'variant-1', locationId: 'location-1',
  from: new Date('2026-01-01T00:00:00Z'), toExclusive: new Date('2026-01-02T00:00:00Z'),
  limit: 1, offset: 0,
};
const movement = {
  id: 'movement-1', type: 'RECEIPT', warehouseId: query.warehouseId, variantId: query.variantId,
  locationId: query.locationId, createdAt: query.from, quantity: 1, beforeOnHand: 0, afterOnHand: 1,
  referenceType: 'PurchaseReceiptLine', referenceId: 'line-1',
  purchaseReceiptLine: {
    id: 'line-1', receiptId: 'receipt-1', purchaseOrderItemId: 'item-1',
    locationId: query.locationId, quantity: 1, movementId: 'movement-1',
    location: { warehouseId: query.warehouseId },
    receipt: { id: 'receipt-1', purchaseOrderId: 'order-1', warehouseId: query.warehouseId },
    purchaseOrderItem: {
      id: 'item-1', purchaseOrderId: 'order-1', variantId: query.variantId,
      orderedQty: 1, receivedQty: 1, unitCost: 100n,
      purchaseOrder: { id: 'order-1', warehouseId: query.warehouseId, status: 'RECEIVED' },
    },
  },
};
function fixture(rows: unknown[] = []) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const tx = { inventoryMovement: { findMany } } as unknown as Prisma.TransactionClient;
  return { findMany, tx };
}

describe('read-only acquisition evidence page', () => {
  it('uses a bounded stable query and returns only page-level provenance', async () => {
    const { findMany, tx } = fixture([movement, { ...movement, id: 'movement-2' }]);
    expect(await readReceiptEvidencePage(tx, principal, query)).toEqual({
      valuationEnabled: false,
      source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE',
      scope: {
        warehouseId: query.warehouseId, variantId: query.variantId, locationId: query.locationId,
        from: query.from.toISOString(), toExclusive: query.toExclusive.toISOString(),
      },
      offset: 0, limit: 1, hasMore: true, recordedPageCount: 1, evidenceRequiredPageCount: 0,
      items: [{
        movementId: movement.id, movementType: movement.type, createdAt: movement.createdAt.toISOString(),
        status: 'PURCHASE_RECEIPT_COST_RECORDED', reason: null,
      }],
    });
    expect(findMany).toHaveBeenCalledOnce();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        warehouseId: query.warehouseId, variantId: query.variantId, locationId: query.locationId,
        createdAt: { gte: query.from, lt: query.toExclusive },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: 0, take: 2,
    }));
  });
  it('rejects contradictory location ownership even when movement and receipt line agree', async () => {
    const { tx, findMany } = fixture([{ ...movement, purchaseReceiptLine: {
      ...movement.purchaseReceiptLine, location: { warehouseId: 'other-warehouse' },
    } }]);
    expect(await readReceiptEvidencePage(tx, principal, query)).toMatchObject({
      recordedPageCount: 0, evidenceRequiredPageCount: 1,
      items: [{ status: 'EVIDENCE_REQUIRED', reason: 'INCONSISTENT_RECEIPT' }],
    });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ purchaseReceiptLine: { select: expect.objectContaining({
        location: { select: { warehouseId: true } },
      }) } }),
    }));
  });
  it('counts missing evidence instead of treating it as zero cost', async () => {
    const { tx } = fixture([{ ...movement, purchaseReceiptLine: null }]);
    expect(await readReceiptEvidencePage(tx, principal, query)).toMatchObject({
      valuationEnabled: false, recordedPageCount: 0, evidenceRequiredPageCount: 1, hasMore: false,
      items: [{ status: 'EVIDENCE_REQUIRED', reason: 'MISSING_RECEIPT_LINE' }],
    });
  });
  it('does not mislabel an empty page as an inventory valuation', async () => {
    const { tx } = fixture();
    expect(await readReceiptEvidencePage(tx, principal, query)).toMatchObject({
      valuationEnabled: false, recordedPageCount: 0, evidenceRequiredPageCount: 0, items: [],
    });
  });
  it.each(['reports.read', 'inventory.read', 'pricing.read'])(
    'refuses access without %s before querying', async denied => {
      const { findMany, tx } = fixture();
      const permissions = new Set([...principal.permissions].filter(key => key !== denied));
      await expect(readReceiptEvidencePage(tx, { ...principal, permissions }, query)).rejects.toThrow('permissions');
      expect(findMany).not.toHaveBeenCalled();
    },
  );
  it('refuses customer authentication even with spoofed permission set', async () => {
    const { findMany, tx } = fixture();
    await expect(readReceiptEvidencePage(tx, { ...principal, authenticationLevel: 'CUSTOMER_OTP' }, query))
      .rejects.toThrow('permissions');
    expect(findMany).not.toHaveBeenCalled();
  });
  const invalid: Partial<ReceiptEvidencePageQuery>[] = [
    { warehouseId: '' }, { warehouseId: undefined }, { variantId: '*' }, { variantId: undefined }, { locationId: 'invalid value' },
    { limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 50_001 },
    { from: new Date('invalid') }, { toExclusive: query.from }, { toExclusive: new Date('2026-03-01T00:00:00Z') },
  ];
  it.each(invalid)('rejects an invalid scope before reading (%o)', async patch => {
    const { findMany, tx } = fixture();
    await expect(readReceiptEvidencePage(tx, principal, { ...query, ...patch })).rejects.toThrow('bounded');
    expect(findMany).not.toHaveBeenCalled();
  });
});

it('checks current quantity continuity beyond the page without inferring cost or disclosing amounts', async () => {
  const { tx, findMany } = fixture([movement]);
  Object.assign(tx, { inventoryBalance: { findUnique: async () => ({ onHand: 1 }) },
    inventoryCostPolicyRevision: { findFirst: async () => ({ method: 'FIFO' }) } });
  expect(await currentCostBlockers(tx, { ...query, locationId: undefined })).toContain('LOCATION_REQUIRED');
  expect(findMany).not.toHaveBeenCalled();
  expect(await currentCostBlockers(tx, query)).toEqual(['POSTING_CONTROLS_REQUIRED']);
  expect(findMany.mock.calls[0][0].where).toEqual({ warehouseId: query.warehouseId, variantId: query.variantId, locationId: query.locationId });
  findMany.mockResolvedValueOnce(Array(1001).fill(movement));
  expect(await currentCostBlockers(tx, query)).toEqual(['POSTING_CONTROLS_REQUIRED', 'HISTORY_LIMIT']);
  findMany.mockResolvedValueOnce([
    { ...movement, beforeOnHand: 4, purchaseReceiptLine: null },
    { ...movement, type: 'RESERVATION', beforeOnHand: 1 },
    { ...movement, type: 'TRANSFER_IN', beforeOnHand: 1, afterOnHand: 2 },
    { ...movement, type: 'SALE', beforeOnHand: 3, afterOnHand: 2, quantity: -1 },
  ]);
  expect(await currentCostBlockers(tx, query)).toEqual(expect.arrayContaining([
    'OPENING_REQUIRED', 'QUANTITY_MISMATCH', 'RECEIPT_REQUIRED', 'ORDER_AMBIGUOUS', 'ATTRIBUTION_REQUIRED', 'SALE_COST_REQUIRED',
  ]));
});
