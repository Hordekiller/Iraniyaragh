import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { hasReceiptEvidencePermissions } from './receipt-cost-evidence-page';

const validId = /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u;
const PAGE_SIZE = 20;
const MAX_INT32 = 2_147_483_647;

export type HistoryQuery = Record<string, unknown>;

export function postingHistoryQuery(principal: AuthPrincipalContext, query: HistoryQuery) {
  if (!hasReceiptEvidencePermissions(principal) || !principal.permissions.has('settings.manage')) throw new ForbiddenException();
  const invalid = () => new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A precise cost history scope and valid cursor are required.' });
  if (!query || Object.keys(query).some(key => !['warehouseId', 'locationId', 'variantId', 'beforeSequence'].includes(key))) throw invalid();
  const { warehouseId, locationId, variantId, beforeSequence } = query;
  if (typeof warehouseId !== 'string' || !validId.test(warehouseId) ||
      typeof locationId !== 'string' || !validId.test(locationId) ||
      typeof variantId !== 'string' || !validId.test(variantId)) throw invalid();
  let cursor: number | undefined;
  if (beforeSequence !== undefined) {
    if (typeof beforeSequence !== 'string' || !/^[1-9][0-9]{0,9}(?![\s\S])/u.test(beforeSequence)) throw invalid();
    cursor = Number(beforeSequence);
    if (cursor > MAX_INT32) throw invalid();
  }
  return { scope: { warehouseId, locationId, variantId }, cursor };
}

export async function readPostingHistory(tx: Prisma.TransactionClient, query: ReturnType<typeof postingHistoryQuery>) {
  const { scope, cursor } = query;
  const balance = await tx.inventoryBalance.findUnique({ where: { warehouseId_locationId_variantId: scope },
    select: { id: true, onHand: true, reserved: true, version: true } });
  if (!balance) return { scope, balance: null, latestSequence: null, items: [], nextBeforeSequence: null };
  const head = await tx.inventoryCostPosting.findFirst({ where: { balanceId: balance.id },
    orderBy: { sequence: 'desc' }, select: { sequence: true } });
  const rows = await tx.inventoryCostPosting.findMany({ where: { balanceId: balance.id, ...(cursor !== undefined ? { sequence: { lt: cursor } } : {}) },
    orderBy: { sequence: 'desc' }, take: PAGE_SIZE + 1,
    select: { sequence: true, policyVersion: true, method: true, quantity: true, remainingIrr: true, acquiredIrr: true, consumedIrr: true,
      createdAt: true, opening: true, openingStocktakeItemId: true, movementCount: true } });
  const items = rows.slice(0, PAGE_SIZE).map(row => ({
    sequence: row.sequence, version: row.policyVersion, method: row.method, quantity: row.quantity,
    remainingIrr: String(row.remainingIrr), acquiredIrr: String(row.acquiredIrr), cogsIrr: String(row.consumedIrr),
    postedAt: row.createdAt.toISOString(), opening: row.opening, evidencedOpening: row.openingStocktakeItemId !== null,
    movementCount: row.movementCount,
  }));
  // History consists exclusively of immutable posted rows. Current physical stock is not a valuation.
  return { scope, balance: { onHand: balance.onHand, reserved: balance.reserved, version: balance.version },
    latestSequence: head?.sequence ?? null, items, nextBeforeSequence: rows.length > PAGE_SIZE ? items[PAGE_SIZE - 1].sequence : null };
}
