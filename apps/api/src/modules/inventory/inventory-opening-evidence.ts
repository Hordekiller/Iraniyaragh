import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { movementFields } from './receipt-cost-evidence-page';
type Scope = { warehouseId: string; locationId: string; variantId: string };
type Movement = Prisma.InventoryMovementGetPayload<{ select: typeof movementFields }>;
type Reservation = { id: string; orderId: string | null; quantity: number };
const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * Strict historical opening, not an import of arbitrary prices. Staff must attest the
 * entire retained history, and the actual same-scope completed stocktake and
 * authoritative receipt/consumption audits must independently agree. Historical
 * source records are used only to compute a carry-forward asset basis; no prior
 * purchase, sale, or stock movement is written or backdated.
 */
export async function evidencedOpening(
  tx: Prisma.TransactionClient, scope: Scope, itemId: string, quantity: number,
  rows: readonly Movement[], consumed: readonly Reservation[],
) {
  if (!rows.length || rows.length > 1000) return null;
  const item = await tx.stocktakeItem.findUnique({ where: { id: itemId }, select: {
    id: true, stocktakeId: true, locationId: true, variantId: true, expectedQty: true, countedQty: true,
    difference: true, movementId: true, countedAt: true, countedById: true,
    stocktake: { select: { id: true, warehouseId: true, status: true, approvedById: true, completedAt: true } },
  } });
  if (!item || item.locationId !== scope.locationId || item.variantId !== scope.variantId || item.stocktake.warehouseId !== scope.warehouseId ||
      item.stocktake.status !== 'COMPLETED' || !item.stocktake.approvedById || !item.stocktake.completedAt ||
      !item.countedAt || !item.countedById || item.countedAt > item.stocktake.completedAt ||
      item.countedQty !== quantity || item.expectedQty !== quantity || item.difference !== 0 || item.movementId !== null ||
      rows.some(row => row.createdAt > item.countedAt! || !['RECEIPT','SALE'].includes(row.type))) return null;
  const malformedNonphysical = await tx.inventoryMovement.findFirst({where:{...scope,
    type:{in:['RESERVATION','RELEASE']},createdAt:{lte:item.countedAt},
    NOT:{beforeOnHand:{equals:tx.inventoryMovement.fields.afterOnHand}}},select:{id:true}});
  if (malformedNonphysical) return null;
  const countAudits = await tx.auditLog.findMany({ where: { action:'stocktake.approved', entityType:'Stocktake', entityId:item.stocktake.id,
    actorId:item.stocktake.approvedById }, select:{ id:true, createdAt:true },take:2 });
  if (countAudits.length !== 1 || countAudits[0].createdAt < item.countedAt) return null;

  const proof = await verifiedCostSourceAudits(tx, scope, rows, consumed);
  if (!proof) return null;
  return { digest:hash([item,countAudits[0],proof]), countedAt:item.countedAt };
}

/** Require the same real receipt and consumption audit provenance for ongoing
 * postings that is required for an evidenced opening. This verifies existing
 * records without changing the digest format of immutable prior postings. */
export async function verifiedCostSourceAudits(
  tx: Prisma.TransactionClient, scope: Scope, rows: readonly Movement[], consumed: readonly Reservation[],
) {
  if (!rows.length) return [];
  const receipts = rows.filter(row => row.type === 'RECEIPT');
  const sales = rows.filter(row => row.type === 'SALE');
  if (receipts.some(row => !row.purchaseReceiptLine || !row.purchaseReceiptLine.receipt.externalReference.trim())) return null;
  const receiptAudits = await tx.auditLog.findMany({ where:{ action:'inventory.balance.changed',entityType:'inventory-movement',
    entityId:{in:receipts.map(row=>row.id)} },select:{id:true,entityId:true,metadata:true,actorId:true},take:receipts.length+1 });
  const saleReservations = new Map(consumed.filter(r=>r.orderId).map(r=>[r.orderId,r]));
  const saleIds = sales.map(row=>saleReservations.get(row.referenceId)?.id);
  if (saleIds.some(id=>!id) || new Set(saleIds).size !== saleIds.length) return null;
  const saleAudits = await tx.auditLog.findMany({where:{action:'inventory.reservation.consumed',entityType:'stock-reservation',
    entityId:{in:saleIds.filter((id):id is string=>Boolean(id))}},select:{id:true,entityId:true,before:true,after:true,metadata:true},take:sales.length+1});
  if (receiptAudits.length !== receipts.length || saleAudits.length !== sales.length) return null;
  const receiptByMovement = new Map(receiptAudits.map(row=>[row.entityId,row]));
  const saleByReservation = new Map(saleAudits.map(row=>[row.entityId,row]));
  const proof: unknown[]=[];
  for (const row of receipts) {
    const audit=receiptByMovement.get(row.id);
    const line=row.purchaseReceiptLine!;
    const meta=record(audit?.metadata);
    if (!audit?.actorId || meta.type!=='RECEIPT' || meta.receiptId!==line.receiptId ||
        meta.warehouseId!==scope.warehouseId || meta.locationId!==scope.locationId || meta.variantId!==scope.variantId ||
        meta.quantity!==row.quantity || meta.beforeOnHand!==row.beforeOnHand || meta.afterOnHand!==row.afterOnHand) return null;
    proof.push([row.id,audit.id,audit.actorId,line.receiptId,line.receipt.externalReference,line.receipt.receivedAt]);
  }
  for (const row of sales) {
    const reservation=saleReservations.get(row.referenceId);
    const audit=reservation && saleByReservation.get(reservation.id);
    if (!reservation || !audit || record(audit.metadata).orderId!==row.referenceId ||
        record(audit.before).onHand!==row.beforeOnHand || record(audit.after).onHand!==row.afterOnHand ||
        reservation.quantity !== -row.quantity) return null;
    proof.push([row.id,audit.id,reservation.id,reservation.orderId]);
  }
  return proof;
}
