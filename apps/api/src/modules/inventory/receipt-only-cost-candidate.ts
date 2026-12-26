import type { InventoryCostMethod } from '@prisma/client';
import { classifyReceiptCostEvidence, type ReceiptCostEvidenceInput } from './receipt-cost-evidence';

const MAX_MOVEMENTS = 10_000;
const MAX_INT32 = 2_147_483_647;
const MAX_I64 = 9_223_372_036_854_775_807n;

type Scope = Pick<ReceiptCostEvidenceInput, 'warehouseId' | 'locationId' | 'variantId'>;
type Event = ReceiptCostEvidenceInput & {
  createdAt: Date;
  /** Trusted adapter must independently reconcile consumption with source reservation/order. */
  consumptionEvidence?: 'VERIFIED';
};
type Pool = { quantity: number; costIrr: bigint };
type CandidateInput = {
  scope: Scope;
  /** Must come from an authoritative, complete history proof, not a query-page count. */
  history: 'VERIFIED_COMPLETE_FROM_ZERO' | 'UNVERIFIED';
  asOf: Date;
  /** Authoritative final on-hand from the same snapshot, not a page sum. */
  expectedOnHand: number;
  selectedMethod: InventoryCostMethod | null;
  policyRevision: number | null;
  movements: readonly Event[];
  onMovement?: (id: string, acquired: bigint, consumed: bigint, remaining: bigint) => void;
};

export type ReceiptOnlyCostCandidate =
  | { valuationEnabled: false; status: 'BLOCKED'; reason: string; movementId?: string }
  | {
      valuationEnabled: false; status: 'CANDIDATE_ONLY'; currency: 'IRR';
      scope: Scope; asOf: string; policyRevision: number; method: InventoryCostMethod;
      rounding: 'FLOOR_ISSUE_REMAINDER_RETAINED';
      quantity: number; remainingCostIrr: string; acquiredCostIrr: string; consumedCostIrr: string;
    };

const blocked = (reason: string, movementId?: string): ReceiptOnlyCostCandidate => ({
  valuationEnabled: false, status: 'BLOCKED', reason, ...(movementId ? { movementId } : {}),
});
const validBalance = (value: number) => Number.isInteger(value) && value >= 0 && value <= MAX_INT32;
const validTime = (value: Date) => value instanceof Date && Number.isFinite(value.getTime());

/**
 * Private calculation kernel, not a report/auth boundary and never a financial
 * write. The configured method alone is NOT an approved costing policy.
 * Requires a trusted, complete, single-scope snapshot whose zero opening and
 * source/order have been verified separately. The snapshot adapter and policy
 * approval still belong to #422. Do not pass receipt evidence pages here.
 *
 * Candidate algorithm: FIFO receipt lots or moving weighted-average pool.
 * For any proportional issue, allocate floor(cost * qty / poolQty) in exact
 * integer IRR, retain the remainder with remaining stock, and consume all
 * residual cost on final issue. No float, direct balance edits or cost guesses.
 * Transfers, returns, adjustments, stocktakes and non-zero opening have no
 * approved attribution policy; any such physical movement blocks the result.
 */
export function calculateReceiptOnlyCostCandidate(input: CandidateInput): ReceiptOnlyCostCandidate {
  if (input.history !== 'VERIFIED_COMPLETE_FROM_ZERO') return blocked('OPENING_OR_HISTORY_EVIDENCE_REQUIRED');
  if ((input.selectedMethod !== 'FIFO' && input.selectedMethod !== 'MOVING_WEIGHTED_AVERAGE') ||
      input.policyRevision === null || !Number.isSafeInteger(input.policyRevision) || input.policyRevision <= 0) {
    return blocked('COST_METHOD_REVISION_REQUIRED');
  }
  if (!validTime(input.asOf) || !validBalance(input.expectedOnHand) || !input.scope.warehouseId || !input.scope.locationId || !input.scope.variantId ||
      input.movements.length > MAX_MOVEMENTS) return blocked('INVALID_OR_UNBOUNDED_SCOPE');

  const lots: Pool[] = [];
  let firstLot = 0;
  let onHand = 0;
  let acquired = 0n;
  let consumed = 0n;
  let remaining = 0n;
  let previousTime = -Infinity;
  let lastPhysicalTime = -Infinity;
  const seen = new Set<string>();
  const seenReceiptLines = new Set<string>();
  for (const movement of input.movements) {
    if (!movement.id || seen.has(movement.id)) return blocked('DUPLICATE_OR_MISSING_MOVEMENT_ID', movement.id);
    seen.add(movement.id);
    if (movement.warehouseId !== input.scope.warehouseId || movement.locationId !== input.scope.locationId ||
        movement.variantId !== input.scope.variantId || !validTime(movement.createdAt)) {
      return blocked('MOVEMENT_OUTSIDE_SCOPE', movement.id);
    }
    const timestamp = movement.createdAt.getTime();
    if (timestamp < previousTime || timestamp > input.asOf.getTime()) return blocked('INVALID_MOVEMENT_ORDER', movement.id);
    previousTime = timestamp;
    if (!validBalance(movement.beforeOnHand) || !validBalance(movement.afterOnHand) ||
        movement.beforeOnHand !== onHand || !Number.isSafeInteger(movement.quantity)) {
      return blocked('UNRECONCILED_QUANTITY', movement.id);
    }
    if (movement.type === 'RESERVATION' || movement.type === 'RELEASE') {
      // Reservations change availability, not physical stock.
      if (movement.beforeOnHand !== movement.afterOnHand) return blocked('UNRECONCILED_QUANTITY', movement.id);
      continue;
    }
    if (movement.type !== 'RECEIPT' && movement.type !== 'SALE') {
      return blocked('MOVEMENT_ATTRIBUTION_POLICY_REQUIRED', movement.id);
    }
    if (timestamp === lastPhysicalTime) return blocked('AMBIGUOUS_PHYSICAL_MOVEMENT_ORDER', movement.id);
    lastPhysicalTime = timestamp;
    if (movement.afterOnHand - movement.beforeOnHand !== movement.quantity) return blocked('UNRECONCILED_QUANTITY', movement.id);
    if (movement.type === 'RECEIPT') {
      const evidence = classifyReceiptCostEvidence(movement);
      if (evidence.status !== 'PURCHASE_RECEIPT_COST_RECORDED') return blocked('RECEIPT_COST_EVIDENCE_REQUIRED', movement.id);
      if (seenReceiptLines.has(evidence.receiptLineId)) return blocked('DUPLICATE_RECEIPT_LINE', movement.id);
      seenReceiptLines.add(evidence.receiptLineId);
      if (input.selectedMethod === 'FIFO') lots.push({ quantity: movement.quantity, costIrr: evidence.recordedLineCostIrr });
      acquired += evidence.recordedLineCostIrr;
      remaining += evidence.recordedLineCostIrr;
      if (remaining > MAX_I64) return blocked('CURRENT_COST_EXCEEDS_I64', movement.id);
    } else {
      if (movement.consumptionEvidence !== 'VERIFIED' || !movement.referenceId ||
          (movement.referenceType !== 'order' && movement.referenceType !== 'stock-reservation')) {
        return blocked('SALE_CONSUMPTION_EVIDENCE_REQUIRED', movement.id);
      }
      if (movement.quantity >= 0 || -movement.quantity > onHand) return blocked('UNRECONCILED_QUANTITY', movement.id);
      let issueQty = -movement.quantity;
      let issueCost = 0n;
      if (input.selectedMethod === 'MOVING_WEIGHTED_AVERAGE') {
        issueCost = remaining * BigInt(issueQty) / BigInt(onHand);
      } else {
        while (issueQty > 0) {
          const lot = lots[firstLot];
          if (!lot || lot.quantity <= 0) return blocked('UNRECONCILED_QUANTITY', movement.id);
          const quantity = Math.min(issueQty, lot.quantity);
          const amount = lot.costIrr * BigInt(quantity) / BigInt(lot.quantity);
          lot.costIrr -= amount;
          lot.quantity -= quantity;
          issueCost += amount;
          issueQty -= quantity;
          if (!lot.quantity) firstLot++;
        }
      }
      consumed += issueCost;
      remaining -= issueCost;
    }
    onHand = movement.afterOnHand;
    input.onMovement?.(movement.id, acquired, consumed, remaining);
    if (remaining < 0n || (!onHand && remaining !== 0n) || acquired !== consumed + remaining) {
      return blocked('UNRECONCILED_COST', movement.id);
    }
  }
  if (onHand !== input.expectedOnHand) return blocked('FINAL_BALANCE_RECONCILIATION_REQUIRED');
  return {
    valuationEnabled: false, status: 'CANDIDATE_ONLY', currency: 'IRR',
    scope: { warehouseId: input.scope.warehouseId, locationId: input.scope.locationId, variantId: input.scope.variantId }, asOf: input.asOf.toISOString(),
    policyRevision: input.policyRevision, method: input.selectedMethod,
    rounding: 'FLOOR_ISSUE_REMAINDER_RETAINED', quantity: onHand,
    acquiredCostIrr: acquired.toString(), consumedCostIrr: consumed.toString(), remainingCostIrr: remaining.toString(),
  };
}
