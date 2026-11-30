import { describe, expect, it, vi } from 'vitest';
import { SeoPagesService } from './seo-pages.service';

function harness() {
  const tx = {
    seoPage: {
      findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(),
    },
    productMedia: { findFirst: vi.fn() },
  };
  const prisma = {
    seoPage: { findUnique: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  const audit = { record: vi.fn() };
  const config = { get: vi.fn(() => 'https://media.iraniyaragh.com/products') };
  const service = new SeoPagesService(prisma as never, audit as never, config as never);
  return { tx, prisma, audit, config, service };
}

describe('SEO page overrides', () => {
  it('rejects routes outside the fixed public allowlist', async () => {
    const { service, prisma } = harness();
    await expect(service.getPublic('checkout')).rejects.toMatchObject({ status: 404 });
    expect(prisma.seoPage.findUnique).not.toHaveBeenCalled();
  });

  it('returns the automatic state without inventing page text', async () => {
    const { service, prisma } = harness();
    prisma.seoPage.findUnique.mockResolvedValue(null);
    expect(await service.getPublic('contact')).toEqual({ data: { seoTitle: null, seoDescription: null, seoOgTitle: null, seoOgDescription: null, image: null } });
  });

  it('uses a ready public media rendition for social previews', async () => {
    const { service, prisma } = harness();
    prisma.seoPage.findUnique.mockResolvedValue({ seoTitle: 'تماس', seoDescription: null, seoOgTitle: null, seoOgDescription: null, seoImageAsset: { state: 'READY', renditions: [{ objectKey: 'share/contact.webp', width: 1200, height: 630 }] } });
    const result = await service.getPublic('contact');
    expect(result.data.image).toEqual({ url: 'https://media.iraniyaragh.com/products/share/contact.webp', width: 1200, height: 630 });
  });

  it('requires a fresh version and refuses an unready share image', async () => {
    const { service, tx, audit } = harness();
    tx.productMedia.findFirst.mockResolvedValue(null);
    await expect(service.update('actor', 'home', { expectedVersion: 0, seoTitle: 'فروشگاه', seoImageAssetId: 'private' })).rejects.toMatchObject({ status: 422 });
    expect(audit.record).not.toHaveBeenCalled();
    tx.seoPage.findUnique.mockResolvedValue({ version: 2 });
    await expect(service.update('actor', 'home', { expectedVersion: 1, seoTitle: 'فروشگاه' })).rejects.toMatchObject({ status: 409 });
    expect(tx.seoPage.updateMany).not.toHaveBeenCalled();
  });

  it('trims reviewed metadata, increments the version and records the edit', async () => {
    const { service, tx, audit } = harness();
    tx.seoPage.findUnique.mockResolvedValue({ version: 2 });
    tx.seoPage.updateMany.mockResolvedValue({ count: 1 });
    tx.seoPage.findUniqueOrThrow.mockResolvedValue({ key: 'about', version: 3, updatedAt: new Date('2026-11-30T00:00:00Z'), seoImageAssetId: null, seoTitle: 'دربارهٔ ایرانی یراق', seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null });
    const result = await service.update('actor', 'about', { expectedVersion: 2, seoTitle: '  دربارهٔ ایرانی یراق  ' });
    expect(tx.seoPage.updateMany).toHaveBeenCalledWith({ where: { key: 'about', version: 2 }, data: { seoTitle: 'دربارهٔ ایرانی یراق', version: { increment: 1 } } });
    expect(audit.record).toHaveBeenCalledOnce();
    expect(result.data.page.version).toBe(3);
  });
});
