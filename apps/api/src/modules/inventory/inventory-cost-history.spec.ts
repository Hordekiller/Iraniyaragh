import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { postingHistoryQuery, readPostingHistory } from './inventory-cost-history';

const rights = ['reports.read', 'inventory.read', 'pricing.read', 'settings.manage'];
const principal = { authenticationLevel: 'STAFF_MFA', permissions: new Set(rights) } as AuthPrincipalContext;
const scope = { warehouseId: 'wh', locationId: 'loc', variantId: 'variant' };
const row = (sequence: number) => ({ sequence, policyVersion: 1, method: 'FIFO', quantity: 1, remainingIrr: 9007199254740993n,
  acquiredIrr: 9007199254740993n, consumedIrr: 0n, createdAt: new Date('2026-12-26T12:00:00Z'), opening: false,
  openingStocktakeItemId: null, movementCount: 1, secretInternalField: 'never exposed' });
function harness() {
  const balance = { id: 'balance-id', onHand: 5, reserved: 2, version: 1 };
  const rows = Array.from({ length: 21 }, (_, index) => row(21 - index));
  const tx = { inventoryBalance: { findUnique: vi.fn(async () => balance as typeof balance | null) },
    inventoryCostPosting: { findFirst: vi.fn(async () => ({ sequence: 21 }) as { sequence: number } | null), findMany: vi.fn(async () => rows) } };
  return { tx, run: (query: Record<string, unknown> = scope) => readPostingHistory(tx as unknown as Prisma.TransactionClient, postingHistoryQuery(principal, query)) };
}
describe('Scoped immutable cost posting history', () => {
  it('requires the exact four permissions and staff MFA', () => {
    for (const missing of rights) expect(() => postingHistoryQuery({ ...principal, permissions: new Set(rights.filter(p => p !== missing)) }, scope)).toThrow();
    expect(() => postingHistoryQuery({ ...principal, authenticationLevel: 'CUSTOMER_OTP' }, scope)).toThrow();
  });
  it.each([{}, { ...scope, locationId: ['loc'] }, { ...scope, warehouseId: 'wh\n' }, { ...scope, variantId: 'x'.repeat(129) },
    { ...scope, approval: 'spoof' }, { ...scope, beforeSequence: '0' }, { ...scope, beforeSequence: '01' },
    { ...scope, beforeSequence: '1.5' }, { ...scope, beforeSequence: '2147483648' }, { ...scope, beforeSequence: ['2'] }])('rejects invalid scope or cursor (%j)', input => {
    expect(() => postingHistoryQuery(principal, input)).toThrow();
  });
  it('returns missing scope without reading any other ledger', async () => {
    const h = harness(); h.tx.inventoryBalance.findUnique.mockResolvedValueOnce(null);
    expect(await h.run()).toEqual({ scope, balance: null, latestSequence: null, items: [], nextBeforeSequence: null });
    expect(h.tx.inventoryCostPosting.findMany).not.toHaveBeenCalled();
  });
  it('keeps empty history distinct from zero cost and uses a bounded scope', async () => {
    const h = harness(); h.tx.inventoryCostPosting.findFirst.mockResolvedValueOnce(null); h.tx.inventoryCostPosting.findMany.mockResolvedValueOnce([]);
    expect(await h.run()).toEqual({ scope, balance: { onHand: 5, reserved: 2, version: 1 }, latestSequence: null, items: [], nextBeforeSequence: null });
    expect(h.tx.inventoryBalance.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { warehouseId_locationId_variantId: scope } }));
  });
  it('paginates immutably and never emits internal secrets or rounded money', async () => {
    const h = harness();
    const result = await h.run();
    expect(result.items).toHaveLength(20); expect(result.latestSequence).toBe(21); expect(result.nextBeforeSequence).toBe(2);
    expect(result.items[0]).toMatchObject({ sequence: 21, remainingIrr: '9007199254740993', cogsIrr: '0' });
    expect(JSON.stringify(result)).not.toContain('never exposed');
    h.tx.inventoryCostPosting.findMany.mockResolvedValueOnce([row(1)]);
    const next = await h.run({ ...scope, beforeSequence: '2' });
    expect(next.nextBeforeSequence).toBeNull(); expect(next.items[0].sequence).toBe(1);
    expect(h.tx.inventoryCostPosting.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { balanceId: 'balance-id', sequence: { lt: 2 } }, take: 21, orderBy: { sequence: 'desc' },
    }));
  });
});
