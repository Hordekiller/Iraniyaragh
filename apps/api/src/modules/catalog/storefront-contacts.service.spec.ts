import { describe, expect, it, vi } from 'vitest';
import { StorefrontContactsController } from './storefront-contacts.controller';
import { StorefrontContactsService, validateContactsUpdate } from './storefront-contacts.service';

const link = { id: 'instagram', channel: 'instagram' as const, label: 'اینستاگرام', value: 'https://www.instagram.com/iraniyaragh/' };

describe('storefront contacts', () => {
  it('accepts secure links and normalizes Persian phone digits', () => {
    const result = validateContactsUpdate({ expectedVersion: 0, links: [link, { id: 'phone', channel: 'phone', label: 'تلفن فروشگاه', value: '۰۲۱ ۱۲۳۴۵۶۷۸' }] });
    expect(result.links[1]?.value).toBe('02112345678');
  });
  it.each(['javascript:alert(1)', 'http://example.com', 'https://user:password@example.com'])('rejects unsafe address %s', value => {
    expect(() => validateContactsUpdate({ expectedVersion: 0, links: [{ ...link, value }] })).toThrow();
  });
  it('rejects duplicate ids, invalid phone and too many entries', () => {
    expect(() => validateContactsUpdate({ expectedVersion: 0, links: [link, link] })).toThrow();
    expect(() => validateContactsUpdate({ expectedVersion: 0, links: [{ ...link, channel: 'phone', value: '123' }] })).toThrow();
    expect(() => validateContactsUpdate({ expectedVersion: 0, links: Array(13).fill(link) })).toThrow();
  });
  it('allows typed seal references only and preserves explicit withdrawal', () => {
    expect(validateContactsUpdate({ expectedVersion: 0, links: [], trustSeal: null }).trustSeal).toBeNull();
    expect(validateContactsUpdate({ expectedVersion: 0, links: [], trustSealVerified: true, trustSeal: { id: '42', code: '0123456789abcdef' } }).trustSeal).toEqual({ id: '42', code: '0123456789abcdef' });
    expect(() => validateContactsUpdate({ expectedVersion: 0, links: [], trustSeal: { id: '42', code: '0123456789abcdef' } })).toThrow();
    for (const seal of [{ id: '42', code: 'https://evil.example' }, { id: '42&x=1', code: '0123456789abcdef' }, { id: '42', code: '0123456789abcdef', url: 'https://evil.example' }]) {
      expect(() => validateContactsUpdate({ expectedVersion: 0, links: [], trustSealVerified: true, trustSeal: seal })).toThrow();
    }
  });
  it('reads, version-checks, updates and audits', async () => {
    const table = { findUnique: vi.fn(async () => null), upsert: vi.fn(async ({ create }: { create: { links: unknown; version: number } }) => ({ ...create, updatedAt: new Date() })) };
    const tx = { $executeRaw: vi.fn(), storefrontContactConfig: table };
    const prisma = { storefrontContactConfig: table, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const audit = { record: vi.fn() };
    const service = new StorefrontContactsService(prisma as never, audit as never);
    expect(await service.readPublic()).toMatchObject({ links: [], trustSeal: { id: '8119011' } });
    expect(await service.update('staff', 'req', { expectedVersion: 0, links: [link] })).toMatchObject({ version: 1, links: [link] });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'storefront.contacts.updated' }), tx);
    await expect(service.update('staff', 'req', { expectedVersion: 1, links: [] })).rejects.toMatchObject({ status: 409 });
  });
  it('preserves legacy edits and does not resurrect an explicitly disabled seal', async () => {
    let row: Record<string, unknown> | null = { links: [], version: 3, updatedAt: new Date(), trustSeal: { disabled: true } };
    const table = {
      findUnique: vi.fn(async () => row),
      upsert: vi.fn(async ({ update }: { update: Record<string, unknown> }) => (row = { ...row, ...update })),
    };
    const tx = { $executeRaw: vi.fn(), storefrontContactConfig: table };
    const service = new StorefrontContactsService({ storefrontContactConfig: table, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, { record: vi.fn() } as never);
    expect((await service.readPublic()).trustSeal).toBeNull();
    await service.update('staff','req',{ expectedVersion: 3, links: [link] });
    expect((await service.readPublic()).trustSeal).toBeNull();
    const trustSeal = { id: '42', code: '0123456789abcdef' };
    await service.update('staff','req',{ expectedVersion: 4, links: [link], trustSeal, trustSealVerified: true });
    expect((await service.readPublic()).trustSeal).toEqual(trustSeal);
    await service.update('staff','req',{ expectedVersion: 5, links: [link], trustSeal: null });
    expect((await service.readPublic()).trustSeal).toBeNull();
  });
  it('keeps admin write behind the controller and exposes only links publicly', async () => {
    const service = { readPublic: vi.fn(async () => ({ links: [link] })), readAdmin: vi.fn(async () => ({ version: 0, links: [link], updatedAt: null })), update: vi.fn(async () => ({ version: 1, links: [], updatedAt: null })) };
    const controller = new StorefrontContactsController(service as never);
    const response = { setHeader: vi.fn() };
    expect(await controller.publicConfig(response)).toEqual({ data: { links: [link] } });
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    await controller.update({ userId: 'staff' } as never, { expectedVersion: 0, links: [] });
    expect(service.update).toHaveBeenCalledWith('staff', expect.anything(), { expectedVersion: 0, links: [] });
  });
});
