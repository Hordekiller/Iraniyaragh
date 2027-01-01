import { describe, expect, it, vi } from 'vitest';
import { StorefrontContactsController } from './storefront-contacts.controller';
import { StorefrontContactsService, validateContactsUpdate, validateIdentityUpdate } from './storefront-contacts.service';

import { defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';
import { Prisma } from '@prisma/client';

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

describe('published storefront identity', () => {
  const copy = { footerTagline: 'یراق‌آلات آزمایشی', organizationDescription: 'معرفی آزمایشی فروشگاه' };
  it('validates only complete plain bounded copy and explicit reset', () => {
    expect(validateIdentityUpdate({ expectedVersion: 0, identity: { ...copy, footerTagline: '  یراق‌آلات آزمایشی  ' } })).toEqual({ expectedVersion: 0, identity: copy });
    expect(validateIdentityUpdate({ expectedVersion: 0, identity: null }).identity).toBeNull();
    for (const raw of [null, [], { expectedVersion: -1, identity: copy }, { expectedVersion: 0 }, { expectedVersion: 0, identity: copy, links: [] },
      ...['', 'x'.repeat(101), '<b>زشت</b>', 'متن\nدیگر', 'متن\u202e', '\u200c\u200c'].map(footerTagline => ({ expectedVersion: 0, identity: { ...copy, footerTagline } })),
      { expectedVersion: 0, identity: { ...copy, organizationDescription: 'x'.repeat(241) } },
      { expectedVersion: 0, identity: { ...copy, secret: 'private' } }]) expect(() => validateIdentityUpdate(raw)).toThrow();
  });
  it('publishes, versions, audits and preserves links, disabled seal and old writers; reset restores defaults', async () => {
    let row: Record<string, unknown> | null = null;
    const table = {
      findUnique: vi.fn(async () => row),
      upsert: vi.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const patch = row ? update : create;
        row = { links: [], ...row, ...patch, updatedAt: new Date(), ...(patch.publicIdentity === Prisma.DbNull ? { publicIdentity: null } : {}) };
        return row;
      }),
    };
    const tx = { $executeRaw: vi.fn(), storefrontContactConfig: table };
    const audit = { record: vi.fn() };
    const service = new StorefrontContactsService({ storefrontContactConfig: table, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, audit as never);
    expect(await service.readIdentity()).toEqual(defaultStorefrontIdentity());
    expect(await service.updateIdentity('staff', 'req', { expectedVersion: 0, identity: copy })).toMatchObject({ identity: copy, version: 1 });
    expect(await service.readIdentity()).toEqual(copy);
    expect(await service.readPublic()).not.toHaveProperty('identity');
    await service.update('staff', 'req', { expectedVersion: 1, links: [link], trustSeal: null, identity: { ...copy, footerTagline: 'ناخواسته' } });
    expect(await service.readAdmin()).toMatchObject({ links: [link], trustSeal: null, identity: copy, version: 2 });
    await expect(service.updateIdentity('staff','req',{ expectedVersion: 1, identity: null })).rejects.toMatchObject({ status: 409 });
    const result = await service.updateIdentity('staff','req',{ expectedVersion: 2, identity: null });
    expect(result).toMatchObject({ identity: defaultStorefrontIdentity(), version: 3 });
    expect(await service.readAdmin()).toMatchObject({ links: [link], trustSeal: null });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'storefront.identity.updated', before: { identity: copy, version: 2 }, after: result }), tx);
    expect(table.findUnique).toHaveBeenCalledWith({ where: { id: 'storefront' }, select: { publicIdentity: true } });
  });
  it('falls back from corrupt persisted data and exposes only validated copy', async () => {
    const service = new StorefrontContactsService({ storefrontContactConfig: { findUnique: async () => ({ publicIdentity: { ...copy, organizationDescription: '<img>' }, links: [], version: 3, updatedAt: new Date() }) } } as never, {} as never);
    expect(await service.readIdentity()).toEqual(defaultStorefrontIdentity());
    expect((await service.readAdmin()).identity).toEqual(defaultStorefrontIdentity());
  });
});
