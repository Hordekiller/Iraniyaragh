import { describe, expect, it, vi } from 'vitest';
import { CommerceAlertsService } from './commerce-alerts.service';

const enabled = { version: 1, stockEnabled: true, priceEnabled: true, cartDelayMinutes: 45 };
function harness() {
  const newsletter = { queueAlerts: vi.fn(), suppressWatch: vi.fn() };
  const db = {
    commerceAlertSettings: { findUnique: vi.fn().mockResolvedValue(enabled), createMany: vi.fn().mockResolvedValue({ count: 1 }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    commerceAlertPreference: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    commerceWatch: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null), count: vi.fn().mockResolvedValue(0),
      create: vi.fn(), deleteMany: vi.fn() },
    productVariant: { findFirst: vi.fn().mockResolvedValue({ salePrice: 250n, inventory: [] }) },
    inAppNotification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const transaction = { ...db, $transaction: async (cb: (tx: typeof db) => unknown) => cb(db) };
  const records = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => (await request.execute(db)).response };
  const audit = { record: vi.fn() };
  return { db, audit, newsletter, service: new CommerceAlertsService(transaction as never, audit as never, records as never, newsletter as never) };
}

describe('private commerce alert policy', () => {
  it('starts all alerts off and applies explicitly versioned settings with an audit record', async () => {
    const { db, audit, service } = harness();
    db.commerceAlertSettings.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(service.settings()).resolves.toEqual({ version: 0, stockEnabled: false, priceEnabled: false, cartDelayMinutes: null });
    const input = { expectedVersion: 0, stockEnabled: true, priceEnabled: true, cartDelayMinutes: 45 };
    await expect(service.updateSettings('staff', 'fixture-create', input)).resolves.toEqual(enabled);
    expect(db.commerceAlertSettings.createMany).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notifications.commerce.settings.updated' }), db);
    await expect(service.updateSettings('staff', 'fixture-stale', input)).rejects.toMatchObject({ status: 409 });
    db.commerceAlertSettings.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.updateSettings('staff', 'fixture-race', { ...input, expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
  });

  it('accepts cart opt-out while paused and rejects new opt-in until configured', async () => {
    const { db, service } = harness();
    db.commerceAlertSettings.findUnique.mockResolvedValue(null);
    await expect(service.setCart('user', true, 'fixture-opt-in')).rejects.toMatchObject({ status: 409 });
    await expect(service.setCart('user', false, 'fixture-opt-out')).resolves.toMatchObject({ cart: false, enabled: { cart: false } });
    db.commerceAlertSettings.findUnique.mockResolvedValue(enabled);
    db.commerceAlertPreference.findUnique.mockResolvedValue({ cart: true });
    await expect(service.setCart('user', true, 'fixture-enabled')).resolves.toMatchObject({ cart: true, enabled: { cart: true } });
  });

  it('binds a price watch to the authoritative price and allows removing it while paused', async () => {
    const { db, service } = harness();
    await service.setWatch('user', 'sku', 'PRICE', true, 'fixture-price');
    expect(db.commerceWatch.create).toHaveBeenCalledWith({ data: { userId: 'user', variantId: 'sku', kind: 'PRICE', quotedPrice: 250n } });
    db.commerceAlertSettings.findUnique.mockResolvedValue(null);
    await expect(service.setWatch('user', 'sku', 'PRICE', true, 'fixture-paused')).rejects.toMatchObject({ status: 409 });
    await service.setWatch('user', 'sku', 'PRICE', false, 'fixture-remove');
    expect(db.commerceWatch.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user', variantId: 'sku', kind: 'PRICE' } });
  });

  it('does not re-create duplicate subscriptions or offer alerts for an unavailable or currently stocked SKU', async () => {
    const { db, service } = harness();
    const watch = (nonce: string) => service.setWatch('user', 'sku', 'STOCK', true, `fixture-${nonce}`);
    db.commerceWatch.findUnique.mockResolvedValueOnce({ id: 'existing' });
    await watch('existing');
    expect(db.commerceWatch.create).not.toHaveBeenCalled();
    db.commerceWatch.count.mockResolvedValueOnce(60);
    await expect(watch('limit')).rejects.toMatchObject({ status: 409 });
    db.productVariant.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ salePrice: 250n, inventory: [{ id: 'stock' }] });
    await expect(watch('unknown')).rejects.toMatchObject({ status: 404 });
    await expect(watch('stocked')).rejects.toMatchObject({ status: 409 });
    await watch('valid');
    expect(db.commerceWatch.create).toHaveBeenCalledWith({ data: { userId: 'user', variantId: 'sku', kind: 'STOCK', quotedPrice: null } });
  });

  it('projects both watch kinds and eligible carts with stable deduplication keys in one transaction', async () => {
    const { db, service, newsletter } = harness();
    db.commerceAlertSettings.findUnique.mockResolvedValueOnce(null);
    await expect(service.dispatch()).resolves.toBe(0);
    db.$queryRaw.mockResolvedValueOnce([{ id: 'price', userId: 'u1', variantId: 'v1', kind: 'PRICE', slug: 'hinge', createdAt: new Date(500) },
      { id: 'stock', userId: 'u2', variantId: 'v2', kind: 'STOCK', slug: 'ی'.repeat(100), createdAt: new Date(600) }]).mockResolvedValueOnce([{ id: 'cart', userId: 'u3', version: 6, updatedAt: new Date(1234) }]);
    await expect(service.dispatch()).resolves.toBe(3);
    expect(db.inAppNotification.createMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ skipDuplicates: true, data: [
      expect.objectContaining({ dedupKey: 'commerce-watch:price', href: '/products/hinge' }),
      expect.objectContaining({ dedupKey: 'commerce-watch:stock', href: '/catalog' }),
    ] }));
    expect(db.inAppNotification.createMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ skipDuplicates: true, data: [
      expect.objectContaining({ dedupKey: 'commerce-cart:cart:6', href: '/cart' }),
    ] }));
    expect(newsletter.queueAlerts).toHaveBeenNthCalledWith(1, db, [
      { userId: 'u1', watchCreatedAt: new Date(500), sourceKey: 'commerce-watch:PRICE:v1:price', text: 'اعلان قیمت کالای انتخابی را در حساب کاربری ببینید.' },
      { userId: 'u2', watchCreatedAt: new Date(600), sourceKey: 'commerce-watch:STOCK:v2:stock', text: 'اعلان موجودی کالای انتخابی را در حساب کاربری ببینید.' },
    ], expect.any(Date));
    expect(newsletter.queueAlerts).toHaveBeenNthCalledWith(2, db, [
      expect.objectContaining({ userId: 'u3', cartUpdatedAt: new Date(1234), sourceKey: 'commerce-cart:cart:6' }),
    ], expect.any(Date));
    expect(db.commerceWatch.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['price', 'stock'] } } });
    await expect(service.dispatch()).resolves.toBe(0);
  });
});
