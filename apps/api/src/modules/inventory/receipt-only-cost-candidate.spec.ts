import { describe, expect, it } from 'vitest';
import { calculateReceiptOnlyCostCandidate } from './receipt-only-cost-candidate';

type Input = Parameters<typeof calculateReceiptOnlyCostCandidate>[0];
type Event = Input['movements'][number];
const scope = { warehouseId: 'warehouse-a', locationId: 'location-a', variantId: 'variant-a' };
const date = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
function receipt(id: string, second: number, before: number, quantity: number, unitCost: bigint): Event {
  return {
    ...scope, id, type: 'RECEIPT', createdAt: date(second), beforeOnHand: before,
    afterOnHand: before + quantity, quantity, referenceType: 'PurchaseReceiptLine', referenceId: 'line-' + id,
    purchaseReceiptLine: {
      id: 'line-' + id, receiptId: 'receipt-' + id, purchaseOrderItemId: 'item-' + id,
      locationId: scope.locationId, movementId: id, quantity, location: { warehouseId: scope.warehouseId },
      receipt: { id: 'receipt-' + id, purchaseOrderId: 'po-' + id, warehouseId: scope.warehouseId },
      purchaseOrderItem: { id: 'item-' + id, purchaseOrderId: 'po-' + id, variantId: scope.variantId,
        orderedQty: quantity, receivedQty: quantity, unitCost,
        purchaseOrder: { id: 'po-' + id, warehouseId: scope.warehouseId, status: 'RECEIVED' } },
    },
  };
}
function sale(id: string, second: number, before: number, quantity: number): Event {
  return { ...scope, id, type: 'SALE', createdAt: date(second), beforeOnHand: before,
    afterOnHand: before - quantity, quantity: -quantity, referenceType: 'order', referenceId: 'order-' + id,
    purchaseReceiptLine: null, consumptionEvidence: 'VERIFIED' };
}
const input = (movements: readonly Event[], method: Input['selectedMethod'] = 'FIFO'): Input => ({
  scope, history: 'VERIFIED_COMPLETE_FROM_ZERO', asOf: date(59), selectedMethod: method, policyRevision: 1,
  expectedOnHand: movements[movements.length - 1]?.afterOnHand ?? 0, movements,
});
const initial = [receipt('a', 1, 0, 2, 1n), receipt('b', 2, 2, 1, 8n)];
const afterFirstSale = [...initial, sale('c', 3, 3, 1)];

describe('private receipt-only cost candidate (not valuation)', () => {
  it('allocates FIFO using distinct recorded receipt costs', () => {
    expect(calculateReceiptOnlyCostCandidate(input(afterFirstSale))).toMatchObject({
      status: 'CANDIDATE_ONLY', valuationEnabled: false, quantity: 2,
      policyRevision: 1, currency: 'IRR', acquiredCostIrr: '10', consumedCostIrr: '1', remainingCostIrr: '9',
    });
    expect(calculateReceiptOnlyCostCandidate(input([...afterFirstSale, sale('d', 4, 2, 2)]))).toMatchObject({
      quantity: 0, acquiredCostIrr: '10', consumedCostIrr: '10', remainingCostIrr: '0',
    });
  });
  it('uses a moving-average exact integer pool and retains the rounding remainder until final issue', () => {
    const movements = [...afterFirstSale, sale('d', 4, 2, 1)];
    expect(calculateReceiptOnlyCostCandidate(input(afterFirstSale, 'MOVING_WEIGHTED_AVERAGE'))).toMatchObject({
      quantity: 2, acquiredCostIrr: '10', consumedCostIrr: '3', remainingCostIrr: '7',
    });
    expect(calculateReceiptOnlyCostCandidate(input(movements, 'MOVING_WEIGHTED_AVERAGE'))).toMatchObject({
      quantity: 1, acquiredCostIrr: '10', consumedCostIrr: '6', remainingCostIrr: '4',
    });
    expect(calculateReceiptOnlyCostCandidate(input([...movements, sale('e', 5, 1, 1)], 'MOVING_WEIGHTED_AVERAGE'))).toMatchObject({
      quantity: 0, acquiredCostIrr: '10', consumedCostIrr: '10', remainingCostIrr: '0',
    });
  });
  it('retains exact integer IRR above Number safe integer and returns decimal strings only', () => {
    const result = calculateReceiptOnlyCostCandidate(input([
      receipt('a', 1, 0, 2, 9_007_199_254_740_993n), sale('b', 2, 2, 1),
    ]));
    expect(result).toMatchObject({ quantity: 1, acquiredCostIrr: '18014398509481986',
      consumedCostIrr: '9007199254740993', remainingCostIrr: '9007199254740993' });
    expect(() => JSON.stringify(result)).not.toThrow();
  });
  it('blocks evidence gaps, missing method, and missing policy revision', () => {
    expect(calculateReceiptOnlyCostCandidate({ ...input(initial), history: 'UNVERIFIED' }))
      .toEqual({ status: 'BLOCKED', valuationEnabled: false, reason: 'OPENING_OR_HISTORY_EVIDENCE_REQUIRED' });
    expect(calculateReceiptOnlyCostCandidate(input(initial, null))).toMatchObject({ reason: 'COST_METHOD_REVISION_REQUIRED' });
    expect(calculateReceiptOnlyCostCandidate({ ...input(initial), policyRevision: null })).toMatchObject({ reason: 'COST_METHOD_REVISION_REQUIRED' });
    expect(calculateReceiptOnlyCostCandidate(input([receipt('a', 1, 5, 1, 10n)]))).toMatchObject({ reason: 'UNRECONCILED_QUANTITY' });
    const unlinked = { ...initial[0], purchaseReceiptLine: null };
    expect(calculateReceiptOnlyCostCandidate(input([unlinked]))).toEqual({
      status: 'BLOCKED', valuationEnabled: false, reason: 'RECEIPT_COST_EVIDENCE_REQUIRED', movementId: 'a',
    });
    const unverifiedSale = { ...afterFirstSale[2], consumptionEvidence: undefined };
    expect(calculateReceiptOnlyCostCandidate(input([...initial, unverifiedSale]))).toMatchObject({ reason: 'SALE_CONSUMPTION_EVIDENCE_REQUIRED' });
  });
  it.each(['TRANSFER_IN', 'TRANSFER_OUT', 'RETURN_IN', 'RETURN_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'STOCKTAKE'] as const)(
    'does not infer attribution for %s or disclose a partial value', type => {
      const movement: Event = { ...sale('unknown', 3, 3, 1), type };
      expect(calculateReceiptOnlyCostCandidate(input([...initial, movement]))).toEqual({
        valuationEnabled: false, status: 'BLOCKED', reason: 'MOVEMENT_ATTRIBUTION_POLICY_REQUIRED', movementId: 'unknown',
      });
    },
  );
  it('does not treat reservations or releases as physical cost consumption', () => {
    const reservation: Event = { ...sale('reserve', 3, 3, 1), type: 'RESERVATION', afterOnHand: 3 };
    const release: Event = { ...reservation, id: 'release', createdAt: date(4), type: 'RELEASE', quantity: 1 };
    expect(calculateReceiptOnlyCostCandidate(input([...initial, reservation, release]))).toMatchObject({
      quantity: 3, remainingCostIrr: '10', consumedCostIrr: '0',
    });
    expect(calculateReceiptOnlyCostCandidate(input([...initial, { ...reservation, afterOnHand: 2 }]))).toMatchObject({
      reason: 'UNRECONCILED_QUANTITY',
    });
  });
  it('rejects different scopes, duplicate movement IDs, date ties, future and out-of-order movements', () => {
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], { ...initial[1], warehouseId: 'other' }])))
      .toMatchObject({ reason: 'MOVEMENT_OUTSIDE_SCOPE' });
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], { ...initial[1], id: 'a' }])))
      .toMatchObject({ reason: 'DUPLICATE_OR_MISSING_MOVEMENT_ID' });
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], { ...initial[1], createdAt: date(1) }])))
      .toMatchObject({ reason: 'AMBIGUOUS_PHYSICAL_MOVEMENT_ORDER' });
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], { ...initial[1], createdAt: date(0) }])))
      .toMatchObject({ reason: 'INVALID_MOVEMENT_ORDER' });
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], { ...initial[1], createdAt: date(60) }])))
      .toMatchObject({ reason: 'INVALID_MOVEMENT_ORDER' });
  });
  it('rejects a missing final balance reconciliation and duplicate source receipt', () => {
    expect(calculateReceiptOnlyCostCandidate({ ...input(initial), expectedOnHand: 4 }))
      .toEqual({ status: 'BLOCKED', valuationEnabled: false, reason: 'FINAL_BALANCE_RECONCILIATION_REQUIRED' });
    expect(calculateReceiptOnlyCostCandidate({ ...input([]), expectedOnHand: 1 }))
      .toMatchObject({ reason: 'FINAL_BALANCE_RECONCILIATION_REQUIRED' });
    const second = receipt('b', 2, 2, 1, 8n);
    second.referenceId = initial[0].referenceId;
    second.purchaseReceiptLine!.id = initial[0].purchaseReceiptLine!.id;
    expect(calculateReceiptOnlyCostCandidate(input([initial[0], second])))
      .toMatchObject({ reason: 'DUPLICATE_RECEIPT_LINE' });
  });
  it('rejects a negative balance and invalid scope size without guessing prices', () => {
    expect(calculateReceiptOnlyCostCandidate({ ...input([...initial, sale('oversell', 3, 3, 4)]), expectedOnHand: 0 }))
      .toMatchObject({ reason: 'UNRECONCILED_QUANTITY' });
    expect(calculateReceiptOnlyCostCandidate(input(Array<Event>(10_001).fill(initial[0]))))
      .toMatchObject({ reason: 'INVALID_OR_UNBOUNDED_SCOPE' });
    expect(calculateReceiptOnlyCostCandidate(input([receipt('a', 1, 0, 1, 9_223_372_036_854_775_807n),
      receipt('b', 2, 1, 1, 1n)]))).toMatchObject({ reason: 'CURRENT_COST_EXCEEDS_I64' });
  });
});
