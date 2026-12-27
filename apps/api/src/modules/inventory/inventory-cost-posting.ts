import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { InventoryCostPosting, Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { hasReceiptEvidencePermissions, movementFields } from './receipt-cost-evidence-page';
import { calculateReceiptOnlyCostCandidate } from './receipt-only-cost-candidate';
import { evidencedOpening, verifiedCostSourceAudits } from './inventory-opening-evidence';

type Scope = { warehouseId: string; locationId: string; variantId: string };
type Input = Scope & { approval?: string; openingStocktakeItemId?: string; historyVerified?: true };
type Entry = { movementId: string; source: string; acquisitionIrr: string; cogsIrr: string; remainingIrr: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function snapshot(row: InventoryCostPosting) {
  return { sequence: row.sequence, method: row.method, version: row.policyVersion, quantity: row.quantity,
    remainingIrr: String(row.remainingIrr), acquiredIrr: String(row.acquiredIrr), cogsIrr: String(row.consumedIrr),
    postedAt: row.createdAt.toISOString(), opening: row.opening, evidencedOpening: row.openingStocktakeItemId !== null };
}
const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Review current stock and source evidence.' });

export function postingScope(principal: AuthPrincipalContext, input: Input): Scope {
  if (!hasReceiptEvidencePermissions(principal) || !principal.permissions.has('settings.manage')) throw new ForbiddenException();
  if (!input || Object.keys(input).some(key => !['warehouseId','locationId','variantId','approval','openingStocktakeItemId','historyVerified'].includes(key)) ||
      [input.warehouseId,input.locationId,input.variantId].some(s => typeof s !== 'string' || !/^[a-zA-Z0-9_-]{1,128}(?![\s\S])/u.test(s)) ||
      (input.approval !== undefined && (typeof input.approval !== 'string' || !/^[a-f0-9]{64}(?![\s\S])/u.test(input.approval))) ||
      (input.openingStocktakeItemId !== undefined && (typeof input.openingStocktakeItemId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}(?![\s\S])/u.test(input.openingStocktakeItemId) || input.historyVerified !== true)) ||
      (input.openingStocktakeItemId === undefined && input.historyVerified !== undefined)) {
    throw new BadRequestException('Invalid posting scope or approval.');
  }
  return { warehouseId: input.warehouseId, locationId: input.locationId, variantId: input.variantId };
}

export async function costPosting(tx: Prisma.TransactionClient, scope: Scope, actorId: string, requestId: string,
  audit: AuditLogService, approval?: string, openingStocktakeItemId?: string) {
  const enabled = process.env.INVENTORY_COST_POSTING_ENABLED === 'true';
  if (approval && !enabled) throw new ForbiddenException();
  const commandKey = hash(openingStocktakeItemId ? [actorId, scope, approval, openingStocktakeItemId] : [actorId, scope, approval]);
  if (approval) {
    const replay = await tx.inventoryCostPosting.findUnique({ where: { commandKey } });
    if (replay) return { state: 'POSTED', posted: snapshot(replay) };
  }
  const balance = await tx.inventoryBalance.findUnique({ where: { warehouseId_locationId_variantId: scope } });
  const prior = balance && await tx.inventoryCostPosting.findFirst({ where: { balanceId: balance.id }, orderBy: { sequence: 'desc' } });
  const posted = prior ? snapshot(prior) : null;
  const blocked = (reason: string) => {
    if (approval) throw stale();
    return { state: 'BLOCKED', reason, posted };
  };
  if (!balance || balance.available + balance.reserved !== balance.onHand) return blocked('BALANCE_REQUIRED');
  const policy = await tx.inventoryCostPolicyRevision.findFirst({ orderBy: { version: 'desc' } });
  if (!policy?.method) return blocked('METHOD_REQUIRED');
  const rows = await tx.inventoryMovement.findMany({ where: { ...scope, type: { notIn: ['RESERVATION','RELEASE'] } },
    select: movementFields, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1001 });
  if (rows.length > 1000) return blocked('HISTORY_LIMIT');
  // Reservation movements are excluded from the cost digest because they must never alter physical stock.
  // Refuse even net-zero corruption in these movements before creating or confirming any posting.
  if (await tx.inventoryMovement.findFirst({ where: { ...scope, type: { in: ['RESERVATION', 'RELEASE'] },
    NOT: { beforeOnHand: { equals: tx.inventoryMovement.fields.afterOnHand } } }, select: { id: true } })) {
    return blocked('NONPHYSICAL_MOVEMENT_MISMATCH');
  }
  const consumed = await tx.stockReservation.findMany({ where: { ...scope, status: 'CONSUMED' },
    select: { id: true, orderId: true, quantity: true }, take: 1001 });
  const evidence = new Map<string, string>();
  for (const sale of rows.filter(m => m.type === 'SALE')) {
    const matches = consumed.filter(r => r.orderId && r.orderId === sale.referenceId);
    if (sale.referenceType !== 'order' || matches.length !== 1 || matches[0].quantity !== -sale.quantity ||
        evidence.has(matches[0].id)) return blocked('SALE_EVIDENCE_REQUIRED');
    evidence.set(matches[0].id, sale.id);
  }
  if (consumed.length !== evidence.size) return blocked('UNMATCHED_CONSUMPTION');
  const sources = rows.map(r => hash([r.id,r.type,r.createdAt,r.beforeOnHand,r.afterOnHand,r.quantity,r.referenceType,r.referenceId,
    // Mutable receivedQty/order status are validated by the calculator, not part of the posting fingerprint;
    // a later valid partial receipt must not invalidate an earlier immutable acquisition.
    r.purchaseReceiptLine && [r.purchaseReceiptLine.id, r.purchaseReceiptLine.receiptId,
      r.purchaseReceiptLine.movementId, r.purchaseReceiptLine.locationId, r.purchaseReceiptLine.quantity,
      r.purchaseReceiptLine.purchaseOrderItemId, r.purchaseReceiptLine.purchaseOrderItem.unitCost.toString(),
      r.purchaseReceiptLine.purchaseOrderItem.variantId, r.purchaseReceiptLine.purchaseOrderItem.orderedQty,
      r.purchaseReceiptLine.receipt.purchaseOrderId, r.purchaseReceiptLine.receipt.warehouseId,
      r.purchaseReceiptLine.location.warehouseId, r.purchaseReceiptLine.purchaseOrderItem.purchaseOrderId,
      r.purchaseReceiptLine.purchaseOrderItem.purchaseOrder.id, r.purchaseReceiptLine.purchaseOrderItem.purchaseOrder.warehouseId],
    consumed.find(c => evidence.get(c.id) === r.id)?.id]));
  if (prior && hash(sources.slice(0,prior.movementCount)) !== prior.sourceDigest) return blocked('SOURCE_CHANGED');
  const opening = !prior || (prior.movementCount === rows.length && prior.policyVersion !== policy.version);
  if (prior && openingStocktakeItemId) return blocked('OPENING_ALREADY_POSTED');
  const historicalOpening = !prior && openingStocktakeItemId !== undefined;
  if (opening && (balance.reserved !== 0 || (!historicalOpening && (balance.onHand !== 0 || (!prior && rows.length > 0))))) return blocked('OPENING_EVIDENCE_REQUIRED');
  if (opening && await tx.stockReservation.count({where:{...scope,status:'ACTIVE'}})>0) return blocked('OPENING_RESERVATION_REQUIRED');
  const historicalProof = historicalOpening
    ? await evidencedOpening(tx,scope,openingStocktakeItemId!,balance.onHand,rows,consumed)
    : null;
  if (historicalOpening && !historicalProof) return blocked('OPENING_SOURCE_EVIDENCE_REQUIRED');
  // Verify a carried opening even on a no-op review or method switch.
  const previousAnchor = prior ? await tx.inventoryCostPosting.findFirstOrThrow({
    where: { balanceId: balance.id, opening: true }, orderBy: { sequence: 'desc' },
  }) : null;
  if (previousAnchor?.openingStocktakeItemId) {
    const proof = await evidencedOpening(tx,scope,previousAnchor.openingStocktakeItemId,previousAnchor.quantity,
      rows.slice(0,previousAnchor.movementCount),consumed);
    if (!proof || proof.digest !== previousAnchor.openingEvidenceDigest) return blocked('OPENING_SOURCE_CHANGED');
  }
  // Purchase receipts outside this location may share one purchase-order item.
  // Reconcile the complete received quantity, not only this scoped subset.
  const receiptItems = new Map(rows.flatMap(row => row.purchaseReceiptLine
    ? [[row.purchaseReceiptLine.purchaseOrderItem.id, row.purchaseReceiptLine.purchaseOrderItem.receivedQty] as const] : []));
  if (receiptItems.size) {
    const totals = await tx.purchaseReceiptLine.groupBy({ by: ['purchaseOrderItemId'],
      where: { purchaseOrderItemId: { in: [...receiptItems.keys()] } }, _sum: { quantity: true } });
    if (totals.length !== receiptItems.size || totals.some(total => total._sum.quantity !== receiptItems.get(total.purchaseOrderItemId))) {
      return blocked('RECEIPT_TOTAL_MISMATCH');
    }
  }
  // The historical proof above already verifies opening-source audits. For
  // ordinary receipt/sale movements, require that same authoritative evidence.
  const ongoingRows = rows.slice(historicalOpening ? rows.length : previousAnchor?.openingStocktakeItemId ? previousAnchor.movementCount : 0);
  if (!await verifiedCostSourceAudits(tx, scope, ongoingRows, consumed)) return blocked('MOVEMENT_SOURCE_AUDIT_REQUIRED');
  if (!opening && prior.movementCount === rows.length) {
    return blocked(prior.quantity === balance.onHand ? 'CURRENT' : 'QUANTITY_MISMATCH');
  }
  // Existing scopes finish their current revision before switching at a reconciled empty cutoff.
  const anchor = opening ? null : previousAnchor;
  const method = anchor?.method ?? policy.method;
  const policyVersion = anchor?.policyVersion ?? policy.version;
  // An evidenced first opening keeps the same historical receipt lots as carry-forward basis.
  // Never emit historical acquisition/sale entries; a later method switch starts at its empty cutoff.
  const start = historicalOpening || anchor?.openingStocktakeItemId ? 0 : anchor?.movementCount ?? rows.length;
  const offset = prior?.movementCount ?? (historicalOpening ? rows.length : 0);
  const entries: Entry[] = [];
  let acquired = 0n, consumedCost = 0n, previous = 0n, index = start;
  if (anchor && rows.slice(anchor.movementCount).some(row => row.createdAt <= anchor.createdAt)) return blocked('PRE_CUTOFF_SOURCE');
  const candidate = calculateReceiptOnlyCostCandidate({
    scope, selectedMethod: method, policyRevision: policyVersion, history: 'VERIFIED_COMPLETE_FROM_ZERO',
    asOf: new Date(), expectedOnHand: balance.onHand,
    movements: rows.slice(start).map(row => ({ ...row, consumptionEvidence: 'VERIFIED' as const })),
    onMovement(id, a, c, remaining) {
      if (index >= offset) entries.push({ movementId: id, source: sources[index], acquisitionIrr: String(a - acquired),
        cogsIrr: String(c - consumedCost), remainingIrr: String(remaining) });
      acquired = a; consumedCost = c;
      if (++index === offset) previous = remaining;
    },
  });
  if (candidate.status === 'BLOCKED') return blocked(candidate.reason);
  if (prior && previous !== prior.remainingIrr) return blocked('POSTED_COST_MISMATCH');
  const sum = (field: 'acquisitionIrr' | 'cogsIrr') => entries.reduce((s,e) => s + BigInt(e[field]), 0n);
  const acquiredIrr = historicalOpening ? BigInt(candidate.remainingCostIrr) : sum('acquisitionIrr'), consumedIrr = sum('cogsIrr');
  if (acquiredIrr > 9223372036854775807n || consumedIrr > 9223372036854775807n) return blocked('COST_OVERFLOW');
  const data = { balanceId: balance.id, sequence: (prior?.sequence ?? 0) + 1, policyVersion, method, opening,
    openingStocktakeItemId: historicalOpening ? openingStocktakeItemId : null, openingEvidenceDigest: historicalProof?.digest ?? null,
    movementCount: rows.length, sourceDigest: hash(sources), quantity: balance.onHand, entries, actorId };
  const fingerprint = hash([scope, data, balance.version]);
  if (!approval) return { state: enabled ? 'READY' : 'DISABLED', posted, method, version: policyVersion, opening, evidencedOpening: historicalOpening,
    remainingIrr: candidate.remainingCostIrr, acquiredIrr: String(acquiredIrr), cogsIrr: String(consumedIrr),
    approval: enabled ? fingerprint : null };
  if (fingerprint !== approval) throw stale();
  const row = await tx.inventoryCostPosting.create({ data: { ...data, acquiredIrr, consumedIrr, commandKey, fingerprint,
    remainingIrr: BigInt(candidate.remainingCostIrr) } });
  await audit.record({ actorId, requestId, entityType: 'InventoryCostPosting', entityId: row.id,
    action: opening ? 'inventory.cost.opened' : 'inventory.cost.posted', after: { policyVersion, method, sequence: row.sequence, evidencedOpening: historicalOpening },
    ...(historicalOpening ? { metadata: { stocktakeItemId: openingStocktakeItemId!, openingEvidenceDigest: historicalProof!.digest, historicalCogsPosted: false } } : {}) }, tx);
  return { state: 'POSTED', posted: snapshot(row) };
}
