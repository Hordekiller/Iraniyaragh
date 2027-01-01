import { describe, expect, it, vi } from 'vitest';
import { defaultStorefrontFooter, defaultStorefrontIdentity, normalizeFooterUrl, normalizeStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import { StorefrontFooterService, validateFooterUpdate } from './storefront-footer.service';
import { StorefrontFooterController } from './storefront-footer.controller';

describe('storefront footer', () => {
  it('preserves all 15 grouped defaults and disables optional links', () => {
    const config = defaultStorefrontFooter();
    expect(validateFooterUpdate({ expectedVersion: 0, ...config })).toEqual({ expectedVersion: 0, ...config });
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, identity: defaultStorefrontIdentity() })).toThrow();
    expect(config.quickLinks).toHaveLength(15);
    expect(config.directions).toMatchObject({ enabled: false, url: '' });
    expect(config.androidApps).toHaveLength(3);
    expect(config.iosInstall.enabled).toBe(false);
    expect(config.androidApps.every(item => !item.enabled && item.url === '')).toBe(true);
  });
  it('preserves legacy ten-route settings and leaves newly introduced links disabled', () => {
    const config = defaultStorefrontFooter();
    const { groups: _groups, quickLinks, ...rest } = config;
    const legacyRoutes = ['about','contact','categories','search','cart','account','blog','help','privacy','terms'];
    const legacy = legacyRoutes.map(route => {
      const entry = quickLinks.find(link => link.route === route)!;
      return { route: entry.route, label: route === 'about' ? 'عنوان قدیمی' : entry.label, enabled: route !== 'contact' };
    });
    const normalized = normalizeStorefrontFooter({ ...rest, quickLinks: legacy });
    expect(normalized?.quickLinks[0]).toMatchObject({ route: 'about', label: 'عنوان قدیمی' });
    expect(normalized?.quickLinks[1]).toMatchObject({ route: 'contact', enabled: false });
    expect(normalized?.quickLinks.slice(10).every(link => !link.enabled)).toBe(true);
    expect(normalized?.groups).toEqual(_groups);
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...rest, quickLinks: legacy })).toThrow();
  });
  it('validates editable groups and group membership', () => {
    const config = defaultStorefrontFooter();
    config.groups.reverse();
    config.groups[0]!.label = 'اطلاعات فروشگاه';
    config.quickLinks[0]!.group = 'support';
    expect(validateFooterUpdate({ expectedVersion: 0, ...config })).toMatchObject(config);
    const invalid = { ...config, groups: [config.groups[0], config.groups[0], config.groups[2]] };
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...invalid })).toThrow();
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, quickLinks: config.quickLinks.map((link, i) => i === 0 ? { ...link, group: 'unknown' } : link) })).toThrow();
  });
  it('allows reordering, editing and hiding while rejecting duplicate and invented routes', () => {
    const config = defaultStorefrontFooter();
    config.quickLinks.reverse();
    config.quickLinks[0]!.label = 'شرایط فروش';
    config.quickLinks[1]!.enabled = false;
    expect(validateFooterUpdate({ expectedVersion: 1, ...config }).quickLinks[0]).toMatchObject({ route: 'terms', label: 'شرایط فروش' });
    config.quickLinks[1] = config.quickLinks[0]!;
    expect(() => validateFooterUpdate({ expectedVersion: 1, ...config })).toThrow();
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...defaultStorefrontFooter(), quickLinks: [{ route: 'https://evil.test', label: 'پیوند', enabled: true }] })).toThrow();
  });
  it.each(['javascript:alert(1)', 'http://www.google.com/maps', 'https://myket.ir.evil.test/app/com.iraniyaragh.app', 'https://www.google.com@evil.test/maps', 'https://evil.test/maps', 'https://www.google.com/url?q=https://evil.test'])('rejects untrusted URL %s', url => {
    expect(normalizeFooterUrl(url, 'directions')).toBeNull();
    expect(normalizeFooterUrl(url, 'myket')).toBeNull();
  });
  it('only permits the store package on the selected official provider and a selected HTTPS map', () => {
    expect(normalizeFooterUrl('https://myket.ir/app/com.iraniyaragh.app', 'myket')).toBe('https://myket.ir/app/com.iraniyaragh.app');
    expect(normalizeFooterUrl('https://myket.ir/app/com.other', 'myket')).toBeNull();
    expect(normalizeFooterUrl('https://play.google.com/store/apps/details?id=com.iraniyaragh.app', 'googlePlay')).not.toBeNull();
    expect(normalizeFooterUrl('https://cafebazaar.ir/app/com.iraniyaragh.app', 'cafeBazaar')).not.toBeNull();
    expect(normalizeFooterUrl('https://play.google.com/store/apps/details?id=com.other', 'googlePlay')).toBeNull();
    expect(normalizeFooterUrl('https://play.google.com/store/apps/details?id=com.iraniyaragh.app&id=com.other', 'googlePlay')).toBeNull();
    expect(normalizeFooterUrl('https://play.google.com/store/apps/details?id=com.iraniyaragh.app&referrer=private', 'googlePlay')).toBeNull();
    expect(normalizeFooterUrl('https://cafebazaar.ir/app/com.iraniyaragh.app.apk', 'cafeBazaar')).toBeNull();
    expect(normalizeFooterUrl('https://myket.ir/app/com.iraniyaragh.app', 'cafeBazaar')).toBeNull();
    expect(normalizeFooterUrl('https://www.google.com/maps/search/?api=1&query=example', 'directions')).not.toBeNull();
    const config = defaultStorefrontFooter();
    config.directions.enabled = true;
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config })).toThrow();
  });
  it('preserves the prior single Myket configuration and never enables new providers implicitly', () => {
    const { androidApps: _new, ...rest } = defaultStorefrontFooter();
    expect(_new).toHaveLength(3);
    const old = { ...rest, androidApp: { label: 'عنوان قبلی', enabled: true, url: 'https://myket.ir/app/com.iraniyaragh.app' } };
    const normalized = normalizeStorefrontFooter(old);
    expect(normalized?.androidApps[0]).toEqual({ provider: 'myket', ...old.androidApp });
    expect(normalized?.androidApps.slice(1).every(app => !app.enabled && app.url === '')).toBe(true);
    expect(() => validateFooterUpdate({ ...old, expectedVersion: 0 })).toThrow();
  });
  it('keeps old footer configuration compatible and requires an explicit safe iOS guide setting', () => {
    const config = defaultStorefrontFooter();
    const { iosInstall, ...old } = config;
    expect(normalizeStorefrontFooter(old)?.iosInstall).toEqual(iosInstall);
    expect(iosInstall.enabled).toBe(false);
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...old })).toThrow();
    const enabled = { ...config, iosInstall: { enabled: true, label: 'نصب در آیفون' } };
    expect(validateFooterUpdate({ expectedVersion: 0, ...enabled }).iosInstall).toEqual(enabled.iosInstall);
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, iosInstall: { enabled: true, label: '<script>invalid</script>' } })).toThrow();
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, iosInstall: { ...iosInstall, url: 'https://evil.test' } })).toThrow();
  });
  it('validates independent provider visibility, order, duplicate and arbitrary provider entries', () => {
    const config = defaultStorefrontFooter();
    config.androidApps.reverse();
    config.androidApps[0] = { provider: 'cafeBazaar', label: 'فروشگاه بازار', enabled: true, url: 'https://cafebazaar.ir/app/com.iraniyaragh.app' };
    expect(validateFooterUpdate({ expectedVersion: 0, ...config }).androidApps[0]).toEqual(config.androidApps[0]);
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, androidApps: [config.androidApps[0], config.androidApps[0], config.androidApps[2]] })).toThrow();
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, androidApps: config.androidApps.map(app => ({ ...app, provider: 'unknown' })) })).toThrow();
    expect(() => validateFooterUpdate({ expectedVersion: 0, ...config, androidApps: config.androidApps.map(app => ({ ...app, enabled: true, url: '' })) })).toThrow();
  });
  it('updates atomically, version checks, records audit and projects public-only fields', async () => {
    let current: { config: unknown; version: number; updatedAt: Date } | null = null;
    const table = { findUnique: vi.fn(async () => current), upsert: vi.fn(async ({ create }: { create: { config: unknown; version: number } }) => current = { ...create, updatedAt: new Date() }) };
    const tx = { $executeRaw: vi.fn(), storefrontFooterConfig: table };
    const prisma = { storefrontFooterConfig: table, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const audit = { record: vi.fn() };
    const service = new StorefrontFooterService(prisma as never, audit as never, { readIdentity: vi.fn(async () => defaultStorefrontIdentity()) } as never);
    expect(await service.readPublic()).toEqual({ ...defaultStorefrontFooter(), identity: defaultStorefrontIdentity() });
    const config = defaultStorefrontFooter();
    config.quickLinks[0]!.enabled = false;
    config.directions.url = 'https://www.google.com/maps/search/?api=1&query=example';
    config.androidApps[2]!.url = 'https://cafebazaar.ir/app/com.iraniyaragh.app';
    expect(await service.update('staff', 'req', { expectedVersion: 0, ...config })).toMatchObject({ version: 1, ...config });
    expect(await service.readPublic()).toEqual({ ...config, identity: defaultStorefrontIdentity(), directions: { ...config.directions, url: '' }, androidApps: config.androidApps.map(item => ({ ...item, url: '' })) });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'storefront.footer.updated' }), tx);
    await expect(service.update('staff', 'req', { expectedVersion: 0, ...config })).rejects.toMatchObject({ status: 409 });
    const controller = new StorefrontFooterController(service);
    expect(await controller.publicConfig()).toEqual({ data: { ...config, identity: defaultStorefrontIdentity(), directions: { ...config.directions, url: '' }, androidApps: config.androidApps.map(item => ({ ...item, url: '' })) } });
  });
  it('retains validated enabled map and application destinations when projecting identity', async () => {
    const config = defaultStorefrontFooter();
    config.directions = { label: 'مسیریابی فروشگاه', enabled: true, url: 'https://www.google.com/maps/search/?api=1&query=example' };
    config.androidApps[0] = { provider: 'myket', label: 'مایکت', enabled: true, url: 'https://myket.ir/app/com.iraniyaragh.app' };
    const identity = { footerTagline: 'متن آزمایشی', organizationDescription: 'معرفی آزمایشی' };
    const prisma = { storefrontFooterConfig: { findUnique: async () => ({ config, version: 2, updatedAt: new Date() }) } };
    const service = new StorefrontFooterService(prisma as never, {} as never, { readIdentity: async () => identity } as never);
    expect(await service.readPublic()).toMatchObject({ identity, directions: config.directions, androidApps: config.androidApps });
    expect(await service.readAdmin()).not.toHaveProperty('identity');
  });

});
