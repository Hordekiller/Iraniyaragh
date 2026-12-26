import { describe, expect, it, vi } from 'vitest';
import { loadPublicBundle } from './public-bundle';

const now = new Date('2026-12-26T00:00:00Z');
const items = [{ variantId: 'one', quantity: 2 }, { variantId: 'two', quantity: 1 }];
function setup(bundleComponents: unknown = items) {
  const findFirst = vi.fn().mockResolvedValue({ bundleComponents });
  return { findFirst, tx: { promotion: { findFirst } } as never };
}

describe('public bundle approval and composition', () => {
  it.each(['', 'other', 'bundle-other', Array.from({ length: 101 }, (_, i) => 'bundle' + i).concat('bundle').join(',')])(
    'fails closed unless explicitly approved: %s', async allowlist => {
      const { tx, findFirst } = setup();
      await expect(loadPublicBundle(tx, 'bundle', 2, now, allowlist)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      expect(findFirst).not.toHaveBeenCalled();
    },
  );
  it('requires matching version, live automatic public conditions and distinct server-owned composition', async () => {
    const { tx, findFirst } = setup();
    await expect(loadPublicBundle(tx, 'bundle', 2, now, 'other, bundle')).resolves.toEqual(items);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'bundle', version: 2, kind: 'FIXED_BUNDLE_PRICE', mode: 'AUTOMATIC',
        isActive: true, tradeOnly: false, customerId: null, firstPurchaseOnly: false,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
        targets: { none: {} },
      },
      select: { bundleComponents: true },
    });
    findFirst.mockResolvedValueOnce(null);
    await expect(loadPublicBundle(tx, 'bundle', 2, now, 'bundle')).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
  });
  it.each([null, [], [items[0]], [items[0], items[0]], [items[0], { variantId: 'two', quantity: 0 }],
    [items[0], { variantId: 'two', quantity: 1_000_000 }], [items[0], { variantId: 'two', quantity: '1' }],
    [items[0], { variantId: ' two', quantity: 1 }], [items[0], null]].map(value => [value]))('rejects malformed stored components %j', async bad => {
      const { tx } = setup(bad);
      await expect(loadPublicBundle(tx, 'bundle', 2, now, 'bundle')).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    });
});
