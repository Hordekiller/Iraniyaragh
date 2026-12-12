import { describe, expect, it, vi } from 'vitest';
import { SalesChannelsService } from './sales-channels.service';
import { trackedSalesSource } from './track-sales-source';

const input = { expectedVersion: 0, onboarding: 'SUBMITTED' as const, merchantReference: ' store-123 ', trackingEnabled: true, sampleProductIds: ['p1', 'p2'] };
const sample = { id: 'p1', slug: 'hinge', name: 'لولا' };
const second = { id: 'p2', slug: 'rail', name: 'ریل' };
const configured = { channel: 'TOROB', ...input, version: 1 };

function setup() {
  const db = {
    salesChannelSetting: {
      findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    product: { findMany: vi.fn().mockResolvedValue([second, sample]) },
  };
  const idempotency = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => (await request.execute(db)).response };
  const audit = { record: vi.fn() };
  return { db, audit, service: new SalesChannelsService(db as never, idempotency as never, audit as never) };
}

describe('marketplace settings', () => {
  it('initializes both channels disabled, then resolves current canonical samples in operator-selected order', async () => {
    const { db, service } = setup();
    await expect(service.list()).resolves.toEqual(['TOROB', 'EMALLS'].map(channel => ({
      channel, registrationUrl: expect.stringMatching(/^https:/u), version: 0, onboarding: 'NOT_REGISTERED', merchantReference: null, trackingEnabled: false, sampleProductIds: [], samples: [],
    })));
    db.salesChannelSetting.findMany.mockResolvedValueOnce([configured]);
    await expect(service.list()).resolves.toMatchObject([{ channel: 'TOROB', samples: [sample, second] }, { channel: 'EMALLS', samples: [] }]);
    db.salesChannelSetting.findMany.mockResolvedValueOnce([configured]);
    db.product.findMany.mockResolvedValueOnce([second]);
    await expect(service.list()).resolves.toMatchObject([{ sampleProductIds: ['p1', 'p2'], samples: [second] }, {}]);
  });

  it('version-checks updates, rejects nonpublic references and omits the merchant reference from audit', async () => {
    const { db, audit, service } = setup();
    expect(() => service.update('TOROB', 'staff', 'fixture-duplicate', { ...input, sampleProductIds: ['p1', 'p1'] })).toThrow();
    expect(() => service.update('TOROB', 'staff', 'fixture-control', { ...input, merchantReference: 'id\nref' })).toThrow();
    db.product.findMany.mockResolvedValueOnce([second]);
    await expect(service.update('TOROB', 'staff', 'fixture-missing', input)).rejects.toMatchObject({ status: 400 });
    await expect(service.update('TOROB', 'staff', 'fixture-create', input)).resolves.toMatchObject({ version: 1, merchantReference: 'store-123', samples: [sample, second] });
    expect(audit.record.mock.calls[0]?.[0]).toMatchObject({ before: { onboarding: 'NOT_REGISTERED', trackingEnabled: false }, after: { version: 1, trackingEnabled: true } });
    expect(JSON.stringify(audit.record.mock.calls[0]?.[0])).not.toContain('store-123');
    db.salesChannelSetting.findUnique.mockResolvedValue(configured);
    await expect(service.update('TOROB', 'staff', 'fixture-stale', input)).rejects.toMatchObject({ status: 409 });
    db.salesChannelSetting.updateMany.mockResolvedValueOnce({ count: 0 });
    const pause = { ...input, expectedVersion: 1, merchantReference: null, trackingEnabled: false, sampleProductIds: [] };
    await expect(service.update('TOROB', 'staff', 'fixture-race', pause)).rejects.toMatchObject({ status: 409 });
    await expect(service.update('TOROB', 'staff', 'fixture-pause', pause)).resolves.toMatchObject({ version: 2, trackingEnabled: false, merchantReference: null });
  });

  it('gates only recognized storefront attribution on current channel settings', async () => {
    const { db } = setup();
    const tx = db as never;
    await expect(trackedSalesSource(tx)).resolves.toBeNull();
    await expect(trackedSalesSource(tx, 'ANDROID_APP')).resolves.toBeNull();
    expect(db.salesChannelSetting.findUnique).not.toHaveBeenCalled();
    await expect(trackedSalesSource(tx, 'TOROB')).resolves.toBeNull();
    db.salesChannelSetting.findUnique.mockResolvedValueOnce({ trackingEnabled: false }).mockResolvedValueOnce({ trackingEnabled: true });
    await expect(trackedSalesSource(tx, 'TOROB')).resolves.toBeNull();
    await expect(trackedSalesSource(tx, 'EMALLS')).resolves.toBe('EMALLS');
    expect(db.salesChannelSetting.findUnique).toHaveBeenLastCalledWith({ where: { channel: 'EMALLS' }, select: { trackingEnabled: true } });
  });
});
