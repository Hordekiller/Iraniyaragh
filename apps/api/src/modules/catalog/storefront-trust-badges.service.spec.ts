import { describe, expect, it, vi } from 'vitest';
import type { StorefrontTrustBadgeInput } from '@iranyaragh/contracts';
import { REQUIRE_AUTH_LEVEL, REQUIRE_FRESH_AUTH, REQUIRE_PERMISSION } from '../auth/auth.guard';
import { StorefrontTrustBadgesController } from './storefront-trust-badges.controller';
import { StorefrontContactsController } from './storefront-contacts.controller';
import { StorefrontTrustBadgesService, validIssuerDomain, validVerificationUrl, validateBadgeUpdate } from './storefront-trust-badges.service';

const badge: StorefrontTrustBadgeInput = { id: 'fixture', issuerType: 'EXTERNAL_ISSUER', issuerDomain: 'issuer.example.org', verificationUrl: 'https://issuer.example.org/check/fixture',
  label: 'Synthetic test badge', mediaId: 'm1', enabled: true, expiresAt: null };
const update = { expectedVersion: 0, approvedDomains: [badge.issuerDomain], badges: [badge], domainsAttested: true, publicationAttested: true };
function fixture() {
  let row: Record<string, unknown> | null = null;
  const table = { findUnique: vi.fn(async () => row), upsert: vi.fn(async ({ create, update }: { create: object; update: object }) => {
    row = { ...(row ? update : create), updatedAt: new Date() }; return row;
  }) };
  const media = { findMany: vi.fn(async () => [{ id: 'm1', renditions: [{ purpose: 'CARD', format: 'webp', width: 240, height: 120, objectKey: 'renditions/safe.webp' }] }]) };
  const refs = { deleteMany: vi.fn(), createMany: vi.fn() };
  const tx = { $executeRaw: vi.fn(), storefrontTrustBadgeConfig: table, productMedia: media, storefrontTrustBadgeMediaReference: refs };
  const prisma = { ...tx, $transaction: vi.fn(async fn => fn(tx)) };
  const audit = { record: vi.fn() };
  const env = { STOREFRONT_ORIGIN: 'https://store.example.org', PUBLIC_MEDIA_ORIGIN: 'https://store.example.org/media/products' };
  const service = new StorefrontTrustBadgesService(prisma as never, audit as never, { get: (name: keyof typeof env) => env[name] } as never);
  return { service, table, media, refs, audit, env, tx };
}
describe('owner-attested generic badges', () => {
  it.each(['localhost','127.0.0.1','192.168.1.1','[::1]','private.internal','xn--fake.org','issuer.example.org.','enamad.ir','trustseal.enamad.ir','issuer.example.org:443','bad_domain.com','issuer.123'])('rejects unsafe or special issuer domain %s', domain => {
    expect(validIssuerDomain(domain)).toBe(false);
  });
  it.each(['javascript:alert(1)','http://issuer.example.org/check','https://issuer.example.org.evil.org/check','https://issuer.example.org@evil.org/check',
    'https://foo@issuer.example.org/check','https://issuer.example.org:443/check','https://issuer.example.org/check#frag','https://issuer.example.org/%0afoo',
    'https://issuer.example.org\\@evil.org','https://evil.org/check'])('rejects unsafe verification URL %s', url => {
    expect(validVerificationUrl(badge.issuerDomain, url)).toBe(false);
  });
  it('requires explicit issuer allowlist and separate attestations, and excludes arbitrary fields', () => {
    expect(validateBadgeUpdate(update).badges).toEqual([badge]);
    for (const wrong of [{ ...update, domainsAttested: undefined }, { ...update, publicationAttested: undefined }, { ...update, approvedDomains: [] },
      { ...update, badges: [{ ...badge, html: '<script>evil()</script>' }] }, { ...update, badges: [{ ...badge, expiresAt: '2000-01-01T00:00:00Z' }] }]) {
      expect(() => validateBadgeUpdate(wrong)).toThrow();
    }
    expect(validateBadgeUpdate({ expectedVersion: 0, approvedDomains: [], badges: [{ ...badge, enabled: false }] }).badges[0]?.enabled).toBe(false);
  });
  it('starts empty, publishes only READY first-party asset projection, audits attestation and withdraws', async () => {
    const f = fixture();
    expect(await f.service.readPublic()).toEqual([]);
    expect(f.media.findMany).not.toHaveBeenCalled();
    await f.service.update('actor', 'req', update);
    expect(f.tx.$executeRaw).toHaveBeenCalled();
    expect(f.refs.createMany).toHaveBeenCalledWith({ data: [{ configId: 'storefront', mediaId: 'm1' }] });
    expect(f.audit.record).toHaveBeenCalledWith(expect.objectContaining({ after: expect.objectContaining({ domainsAttested: true, publicationAttested: true }) }), f.tx);
    expect(await f.service.readPublic()).toEqual([{ id: badge.id, issuerDomain: badge.issuerDomain, verificationUrl: badge.verificationUrl,
      label: badge.label, expiresAt: null, image: { url: '/media/products/renditions/safe.webp', width: 240, height: 120 } }]);
    expect(f.media.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ state: 'READY', assetScope: 'STOREFRONT', productId: null, kind: 'IMAGE' }) }));
    await expect(f.service.update('actor', 'req', update)).rejects.toMatchObject({ status: 409 });
    await f.service.update('actor', 'req', { expectedVersion: 1, approvedDomains: [], badges: [], });
    expect(await f.service.readPublic()).toEqual([]);
    expect(f.refs.deleteMany).toHaveBeenCalledTimes(2);
  });
  it('rejects missing/unsafe media and suppresses expired or unavailable assets and off-site media origin', async () => {
    const f = fixture();
    f.media.findMany.mockResolvedValueOnce([]);
    await expect(f.service.update('actor', 'req', update)).rejects.toMatchObject({ status: 400 });
    expect(f.table.upsert).not.toHaveBeenCalled();
    f.env.PUBLIC_MEDIA_ORIGIN = 'https://offsite.example.org/media/products';
    await expect(f.service.update('actor', 'req', update)).rejects.toMatchObject({ status: 400 });
    f.env.PUBLIC_MEDIA_ORIGIN = 'https://store.example.org/media/products';
    const expiry = '2099-01-01T00:00:00Z';
    await f.service.update('actor', 'req', { ...update, badges: [{ ...badge, expiresAt: expiry }] });
    expect(await f.service.readPublic(new Date(expiry))).toEqual([]);
    f.media.findMany.mockResolvedValueOnce([]);
    expect(await f.service.readPublic()).toEqual([]);
    f.env.PUBLIC_MEDIA_ORIGIN = 'https://offsite.example.org/media/products';
    expect(await f.service.readPublic()).toEqual([]);
  });
  it('requires permissions and fresh staff MFA, and leaves usual contact calls untouched', async () => {
    const handler = StorefrontTrustBadgesController.prototype.update;
    expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL, handler)).toBe('STAFF_MFA');
    expect(Reflect.getMetadata(REQUIRE_PERMISSION, handler)).toBe('settings.manage');
    expect(Reflect.getMetadata(REQUIRE_FRESH_AUTH, handler)).toBe(true);
    const readPublic = vi.fn(async () => []);
    const controller = new StorefrontContactsController({ readPublic: async () => ({ links: [] }) } as never, { readPublic } as never);
    const response = { setHeader: vi.fn() };
    await controller.publicConfig(response);
    expect(readPublic).not.toHaveBeenCalled();
    expect(await controller.publicConfig(response, '1')).toEqual({ data: { links: [], trustBadges: [] } });
    expect(response.setHeader).toHaveBeenLastCalledWith('Cache-Control', 'no-store');
    readPublic.mockRejectedValueOnce(new Error('synthetic failure'));
    expect(await controller.publicConfig(response, '1')).toEqual({ data: { links: [], trustBadges: [] } });
  });
});
