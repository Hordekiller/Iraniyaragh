import { BadRequestException, ConflictException, Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type HomepageBannerConfig } from '@prisma/client';
import { createHash } from 'node:crypto';
import type {
  HomepageBannerAdmin, HomepageBannerImage, HomepageBannerInput, HomepageBannerMediaOption,
  HomepageBannersAdminConfig, HomepageBannersPublicConfig, HomepageBannersUpdate,
} from '@iranyaragh/contracts';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { widestRenditionProjection } from '../media/media-url';

const CONFIG_ID = 'storefront';
// Value imports from the unbuilt contracts package crash compiled Node; keep in sync with HOMEPAGE_BANNER_SLOTS.
const HOMEPAGE_BANNER_SLOTS = 4;
const HOMEPAGE_PROMO_BANNER_SLOTS = 6;
const legacySlug = { AFTER_RAILS: 'drawer-slides', AFTER_SCREWS: 'screws-and-wall-plugs' };
const placedBanner = (b: HomepageBannerInput) => b?.afterCategoryId !== undefined || b?.placement !== undefined;
const PLACEMENTS = new Set(['AFTER_RAILS', 'AFTER_SCREWS']);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MEDIA_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const CABINET_MEDIA: Record<string, { path: string; alt: string; name: string }> = {
  'cabinet-hinge-hero': { path: '/images/cabinet-hinge-hero.webp', alt: 'لولای آرام‌بند کابینت', name: 'تصویر آماده: لولا' },
  'cabinet-drawer-hero': { path: '/images/cabinet-drawer-hero.webp', alt: 'ریل کشوی کابینت', name: 'تصویر آماده: ریل کشو' },
  'cabinet-handle-hero': { path: '/images/cabinet-handle-hero.webp', alt: 'دستگیره کابینت', name: 'تصویر آماده: دستگیره' },
  'cabinet-lift-hero': { path: '/images/cabinet-lift-hero.webp', alt: 'جک درب کابینت', name: 'تصویر آماده: جک کابینت' },
};
const DEFAULT_BANNERS: HomepageBannerInput[] = [
  { id: 'cabinet-hinges', title: 'لولا و یراق کابینت', subtitle: 'انتخاب لولای مناسب برای درب کابینت', ctaLabel: 'مشاهده لولاها', href: '/search?q=%D9%84%D9%88%D9%84%D8%A7', desktopMediaId: 'cabinet-hinge-hero', mobileMediaId: null, imageAlt: 'لولای آرام‌بند روی درب کابینت', enabled: true, publishAt: null, unpublishAt: null },
  { id: 'cabinet-drawers', title: 'ریل کشو', subtitle: 'حرکت نرم و دسترسی آسان به کشوها', ctaLabel: 'مشاهده ریل‌ها', href: '/search?q=%D8%B1%DB%8C%D9%84%20%DA%A9%D8%B4%D9%88', desktopMediaId: 'cabinet-drawer-hero', mobileMediaId: null, imageAlt: 'ریل فلزی کشوی کابینت', enabled: true, publishAt: null, unpublishAt: null },
  { id: 'cabinet-handles', title: 'دستگیره کابینت', subtitle: 'جزئیاتی که ظاهر کابینت را کامل می‌کنند', ctaLabel: 'مشاهده دستگیره‌ها', href: '/search?q=%D8%AF%D8%B3%D8%AA%DA%AF%DB%8C%D8%B1%D9%87', desktopMediaId: 'cabinet-handle-hero', mobileMediaId: null, imageAlt: 'دستگیره‌های کابینت چوبی', enabled: true, publishAt: null, unpublishAt: null },
  { id: 'cabinet-lifts', title: 'جک درب کابینت', subtitle: 'راهکار باز شدن راحت درب‌های بالایی', ctaLabel: 'مشاهده جک‌ها', href: '/search?q=%D8%AC%DA%A9%20%DA%A9%D8%A7%D8%A8%DB%8C%D9%86%D8%AA', desktopMediaId: 'cabinet-lift-hero', mobileMediaId: null, imageAlt: 'جک فلزی درب کابینت چوبی', enabled: true, publishAt: null, unpublishAt: null },
  ...([
  {
    "id": "home-project-buying-v2",
    "placement": "AFTER_RAILS",
    "title": "قیمت همکار و خرید پروژه‌ای",
    "subtitle": "برای تأمین یراق چند کابینت یا خرید عمده، با فروشگاه درباره شرایط همکاری و انتخاب کالا هماهنگ کنید.",
    "ctaLabel": "مشاوره خرید همکار",
    "href": "/help",
    "desktopMediaId": "cabinet-drawer-hero",
    "mobileMediaId": null,
    "imageAlt": "ریل کشوی کابینت",
    "enabled": true,
    "publishAt": null,
    "unpublishAt": null
  },
  {
    "id": "home-custom-doors-v2",
    "placement": "AFTER_SCREWS",
    "title": "تولید درب سفارشی دکوفیکس",
    "subtitle": "مدل، پروفیل، شیشه و مشخصات دلخواه درب را در مسیر سفارش اختصاصی انتخاب کنید.",
    "ctaLabel": "سفارش ساخت درب",
    "href": "/custom-doors",
    "desktopMediaId": "cabinet-handle-hero",
    "mobileMediaId": null,
    "imageAlt": "دستگیره کابینت چوبی",
    "enabled": true,
    "publishAt": null,
    "unpublishAt": null
  }
] as HomepageBannerInput[]),
];

export function isSafeBannerHref(href: string): boolean {
  if (href.length > 500 || /[\s\\]/u.test(href) || [...href].some(ch => ch.charCodeAt(0) < 32)) return false;
  if (href.startsWith('/')) return !href.startsWith('//');
  try { return new URL(href).protocol === 'https:'; } catch { return false; }
}

const text = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && value.trim().length >= min && value.length <= max;
const date = (value: unknown): value is string | null => value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));

export function validateBanners(input: HomepageBannersUpdate, allowHomepagePlacements = false): HomepageBannerInput[] {
  const banners = input?.banners;
  const ok = Number.isSafeInteger(input?.expectedVersion) && input.expectedVersion >= 0 && Array.isArray(banners) && banners.length <= (allowHomepagePlacements ? HOMEPAGE_PROMO_BANNER_SLOTS : HOMEPAGE_BANNER_SLOTS) &&
    banners.filter(b => !placedBanner(b)).length <= HOMEPAGE_BANNER_SLOTS &&
    banners.filter(placedBanner).length <= (allowHomepagePlacements ? 2 : 0) &&
    banners.every(b => (b?.placement === undefined || PLACEMENTS.has(b.placement)) &&
      (b?.afterCategoryId === undefined || (typeof b.afterCategoryId === 'string' && MEDIA_ID.test(b.afterCategoryId)))) &&
    new Set(banners.filter(placedBanner).map(b => b.afterCategoryId ? 'id:' + b.afterCategoryId : 'legacy:' + b.placement)).size === banners.filter(placedBanner).length &&
    new Set(banners.map(b => b?.id)).size === banners.length &&
    banners.every(b => b && typeof b.id === 'string' && ID.test(b.id) && text(b.title, 80, 1) && (b.subtitle === null || text(b.subtitle, 160)) &&
      text(b.ctaLabel, 40, 1) && typeof b.href === 'string' && isSafeBannerHref(b.href) && typeof b.desktopMediaId === 'string' && MEDIA_ID.test(b.desktopMediaId) &&
      (b.mobileMediaId === null || (typeof b.mobileMediaId === 'string' && MEDIA_ID.test(b.mobileMediaId))) && text(b.imageAlt, 200, 1) &&
      typeof b.enabled === 'boolean' && date(b.publishAt) && date(b.unpublishAt) &&
      !(b.publishAt && b.unpublishAt && Date.parse(b.unpublishAt) <= Date.parse(b.publishAt)));
  if (!ok) throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Banner fields are incomplete, unsafe or exceed the available slots.' });
  return banners.map(b => ({
    id: b.id, ...(b.afterCategoryId !== undefined ? { afterCategoryId: b.afterCategoryId } : {}), ...(b.placement !== undefined ? { placement: b.placement } : {}), title: b.title.trim(), subtitle: b.subtitle?.trim() || null, ctaLabel: b.ctaLabel.trim(), href: b.href, desktopMediaId: b.desktopMediaId,
    mobileMediaId: b.mobileMediaId, imageAlt: b.imageAlt.trim(), enabled: b.enabled,
    publishAt: b.publishAt ? new Date(b.publishAt).toISOString() : null, unpublishAt: b.unpublishAt ? new Date(b.unpublishAt).toISOString() : null,
  }));
}

export function isLive(banner: Pick<HomepageBannerInput, 'enabled' | 'publishAt' | 'unpublishAt'>, now: Date): boolean {
  return banner.enabled && (!banner.publishAt || Date.parse(banner.publishAt) <= now.getTime()) && (!banner.unpublishAt || Date.parse(banner.unpublishAt) > now.getTime());
}

@Injectable()
export class HomepageBannersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private get origin(): string { return this.config?.get('PUBLIC_MEDIA_ORIGIN', { infer: true }) ?? 'http://localhost:9000/products'; }

  private builtinImage(id: string): HomepageBannerImage | undefined {
    const asset = Object.hasOwn(CABINET_MEDIA, id) ? CABINET_MEDIA[id] : undefined;
    if (!asset) return undefined;
    return { url: asset.path, width: 1672, height: 941 };
  }

  private async images(ids: string[], client: Pick<PrismaService, 'productMedia'> = this.prisma): Promise<Map<string, HomepageBannerImage>> {
    const productIds = ids.filter(id => !Object.hasOwn(CABINET_MEDIA, id));
    const rows = productIds.length ? await client.productMedia.findMany({ where: { id: { in: productIds }, assetScope: 'PRODUCT', state: 'READY', kind: 'IMAGE' }, include: { renditions: true } }) : [];
    const map = new Map<string, HomepageBannerImage>();
    for (const id of ids) { const image = this.builtinImage(id); if (image) map.set(id, image); }
    for (const row of rows) { const p = widestRenditionProjection(this.origin, row.renditions); if (p) map.set(row.id, p); }
    return map;
  }

  private async targets(items: HomepageBannerInput[], client: Pick<PrismaService, 'category'>, previous?: HomepageBannerInput[]) {
    const placed = items.filter(placedBanner);
    if (!placed.length || (!previous && placed.every(item => item.afterCategoryId))) return items;
    const earlier = (item: HomepageBannerInput) => previous?.find(old => old.id === item.id);
    const rows = await client.category.findMany({
      where: { OR: [
        { id: { in: placed.flatMap(item => item.afterCategoryId ? [item.afterCategoryId] : []) } },
        { slug: { in: placed.flatMap(item => item.placement && !item.afterCategoryId ? [legacySlug[item.placement]] : []) } },
      ] }, select: { id: true, slug: true },
    });
    const used = new Set<string>();
    return items.map(item => {
      const old = earlier(item);
      const retained = old && item.placement && old.placement === item.placement ? old.afterCategoryId : undefined;
      const target = item.afterCategoryId ?? retained ?? (item.placement ? rows.find(row => row.slug === legacySlug[item.placement!])?.id : undefined);
      if (!target) return item;
      if (previous && (used.has(target) || (item.afterCategoryId && !rows.some(row => row.id === target) && old?.afterCategoryId !== target))) {
        throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Choose a distinct existing banner category.' });
      }
      used.add(target);
      return { ...item, afterCategoryId: target };
    });
  }

  private async project(row: HomepageBannerConfig | null, client: Pick<PrismaService, 'category' | 'productMedia'> = this.prisma): Promise<HomepageBannersAdminConfig> {
    const ordinary = (row?.banners ?? DEFAULT_BANNERS) as unknown as HomepageBannerInput[];
    const placed = (row?.placedBanners ?? []) as unknown as HomepageBannerInput[];
    const stored = await this.targets([...ordinary, ...placed.filter(item => !ordinary.some(other => other.id === item.id))], client);
    const images = await this.images(stored.flatMap(b => b.mobileMediaId ? [b.desktopMediaId, b.mobileMediaId] : [b.desktopMediaId]), client);
    const banners: HomepageBannerAdmin[] = stored.map(b => ({ ...b, desktopImage: images.get(b.desktopMediaId) ?? null, mobileImage: b.mobileMediaId ? images.get(b.mobileMediaId) ?? null : null }));
    return { version: row?.version ?? 0, banners, updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  async readAdmin(): Promise<HomepageBannersAdminConfig> {
    return this.project(await this.prisma.homepageBannerConfig.findUnique({ where: { id: CONFIG_ID } }));
  }

  /** Only enabled, in-window banners whose desktop image is READY are exposed. */
  async readPublic(now = new Date()): Promise<HomepageBannersPublicConfig> {
    const config = await this.readAdmin();
    return { banners: config.banners.flatMap(b => !isLive(b, now) || !b.desktopImage ? [] : [{
      id: b.id, ...(b.afterCategoryId !== undefined ? { afterCategoryId: b.afterCategoryId } : {}), ...(b.placement !== undefined ? { placement: b.placement } : {}), title: b.title, subtitle: b.subtitle, ctaLabel: b.ctaLabel, href: b.href, imageAlt: b.imageAlt, desktopImage: b.desktopImage, mobileImage: b.mobileImage,
    }]) };
  }

  async mediaOptions(): Promise<HomepageBannerMediaOption[]> {
    const rows = await this.prisma.productMedia.findMany({
      where: { assetScope: 'PRODUCT', state: 'READY', kind: 'IMAGE' }, orderBy: { createdAt: 'desc' }, take: 60, include: { renditions: true, product: { select: { name: true } } },
    });
    return [
      ...Object.entries(CABINET_MEDIA).map(([id, asset]) => ({ id, ...this.builtinImage(id)!, alt: asset.alt, productName: asset.name })),
      ...rows.flatMap(row => { const p = widestRenditionProjection(this.origin, row.renditions); return p ? [{ id: row.id, ...p, alt: row.altText ?? '', productName: row.product?.name ?? row.originalFilename }] : []; }),
    ];
  }

  async update(actorId: string, requestId: string, raw: HomepageBannersUpdate, idempotencyKey: string): Promise<HomepageBannersAdminConfig> {
    const banners = validateBanners(raw, true);
    const keyHash = digest(idempotencyKey);
    const payloadHash = digest(JSON.stringify({ expectedVersion: raw.expectedVersion, banners }));
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892596)`;
      const replay = await tx.homepageBannerCommand.findUnique({ where: { actorId_keyHash: { actorId, keyHash } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This retry key belongs to different banner settings.' });
        return replay.response as unknown as HomepageBannersAdminConfig;
      }
      const current = await tx.homepageBannerConfig.findUnique({ where: { id: CONFIG_ID } });
      if ((current?.version ?? 0) !== raw.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Banner settings changed; reload before saving.' });
      const ids = [...new Set(banners.flatMap(b => b.mobileMediaId ? [b.desktopMediaId, b.mobileMediaId] : [b.desktopMediaId]))];
      const images = await this.images(ids, tx);
      if (ids.some(id => !images.has(id))) throw new BadRequestException({ code: 'INVALID_MEDIA', message: 'Every banner image must be a ready, processed image.' });
      const before = await this.project(current, tx);
      const normalized = await this.targets(banners, tx, before.banners);
      const data = {
        banners: normalized.filter(item => !placedBanner(item)) as unknown as Prisma.InputJsonValue,
        placedBanners: normalized.filter(placedBanner) as unknown as Prisma.InputJsonValue,
      };
      const nextVersion = (current?.version ?? 0) + 1;
      const row = current
        ? await tx.homepageBannerConfig.update({ where: { id: CONFIG_ID }, data: { version: nextVersion, ...data } })
        : await tx.homepageBannerConfig.create({ data: { id: CONFIG_ID, version: nextVersion, ...data } });
      const result = await this.project(row, tx);
      await this.audit.record({ actorId, requestId, action: 'storefront.homepage_banners.updated', entityType: 'homepage_banner_config', entityId: CONFIG_ID, before, after: result }, tx);
      await tx.homepageBannerCommand.create({ data: { actorId, keyHash, payloadHash, response: result as unknown as Prisma.InputJsonObject } });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 });
  }
}
