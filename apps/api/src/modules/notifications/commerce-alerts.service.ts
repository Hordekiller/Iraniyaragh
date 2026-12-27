import { NewsletterDeliveryService } from './newsletter-delivery.service';
import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CommerceAlertPreferences, CommerceAlertSettings, CommerceWatchKind } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { getRequestId } from '../../common/request-context';
import { withSerializableRetry, isPrismaTransactionConflict } from '../../common/serializable-retry';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { publicProductWhere } from '../catalog/public-catalog-policy';

const settingsId = 'commerce';
const batch = 100;
const maxSubscriptions = 60;
const defaults: CommerceAlertSettings = { version: 0, stockEnabled: false, priceEnabled: false, cartDelayMinutes: null };
const missing = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Product variant is unavailable.' });

@Injectable()
export class CommerceAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly idempotency: CatalogIdempotencyService,
    @Optional() private readonly newsletter?: NewsletterDeliveryService,
  ) {}

  async settings(db: Prisma.TransactionClient = this.prisma): Promise<CommerceAlertSettings> {
    return await db.commerceAlertSettings.findUnique({
      where: { id: settingsId },
      select: { version: true, stockEnabled: true, priceEnabled: true, cartDelayMinutes: true },
    }) ?? defaults;
  }

  async updateSettings(actorId: string, key: string, input: Omit<CommerceAlertSettings, 'version'> & { expectedVersion: number }) {
    const { expectedVersion, ...values } = input;
    return this.idempotency.run({
      actorId, scope: 'notifications.commerce.settings', key, payload: input,
      execute: async tx => {
        const current = await this.settings(tx);
        const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Reload the current notification settings.' });
        if (current.version !== expectedVersion) throw stale();
        const changed = current.version
          ? await tx.commerceAlertSettings.updateMany({
              where: { id: settingsId, version: expectedVersion },
              data: { ...values, version: { increment: 1 } },
            })
          : await tx.commerceAlertSettings.createMany({ data: { id: settingsId, ...values }, skipDuplicates: true });
        if (!changed.count) throw stale();
        const response = await this.settings(tx);
        await this.audit.record({
          actorId, requestId: getRequestId(), action: 'notifications.commerce.settings.updated',
          entityType: 'CommerceAlertSettings', entityId: settingsId, before: current, after: response,
        }, tx);
        return { response };
      },
    });
  }

  async preferences(userId: string, db: Prisma.TransactionClient = this.prisma): Promise<CommerceAlertPreferences> {
    const [settings, preference, watches] = await Promise.all([
      this.settings(db),
      db.commerceAlertPreference.findUnique({ where: { userId }, select: { cart: true } }),
      db.commerceWatch.findMany({
        where: { userId }, select: { variantId: true, kind: true }, orderBy: { id: 'asc' }, take: maxSubscriptions,
      }),
    ]);
    return {
      enabled: { stock: settings.stockEnabled, price: settings.priceEnabled, cart: settings.cartDelayMinutes !== null },
      cart: preference?.cart ?? false,
      watches,
    };
  }

  setCart(userId: string, enabled: boolean, key: string) {
    return this.idempotency.run({
      actorId: userId, scope: 'notifications.commerce.cart', key, payload: { enabled },
      execute: async tx => {
        const { cartDelayMinutes } = await this.settings(tx);
        if (enabled && cartDelayMinutes === null) throw new ConflictException({ code: 'CONFLICT', message: 'Cart reminders are paused.' });
        await tx.commerceAlertPreference.upsert({
          where: { userId }, create: { userId, cart: enabled }, update: { cart: enabled },
        });
        return { response: await this.preferences(userId, tx) };
      },
    });
  }

  setWatch(userId: string, variantId: string, kind: CommerceWatchKind, enabled: boolean, key: string) {
    return this.idempotency.run({
      actorId: userId, scope: 'notifications.commerce.watch', key, payload: { variantId, kind, enabled },
      execute: async tx => {
        if (!enabled) {
          await tx.commerceWatch.deleteMany({ where: { userId, variantId, kind } });
          await this.newsletter?.suppressWatch(tx, userId, variantId, kind);
          return { response: await this.preferences(userId, tx) };
        }
        const settings = await this.settings(tx);
        if (!(kind === 'STOCK' ? settings.stockEnabled : settings.priceEnabled)) {
          throw new ConflictException({ code: 'CONFLICT', message: 'This alert kind is paused.' });
        }
        const existing = await tx.commerceWatch.findUnique({ where: { userId_variantId_kind: { userId, variantId, kind } }, select: { id: true } });
        if (existing) return { response: await this.preferences(userId, tx) };
        if (await tx.commerceWatch.count({ where: { userId } }) >= maxSubscriptions) {
          throw new ConflictException({ code: 'CONFLICT', message: 'Remove another alert before subscribing.' });
        }
        const variant = await tx.productVariant.findFirst({
          where: { id: variantId, isActive: true, status: 'ACTIVE', product: { ...publicProductWhere, status: 'ACTIVE' } },
          select: { salePrice: true, inventory: {
            where: { available: { gt: 0 }, warehouse: { isActive: true }, location: { isActive: true } },
            take: 1, select: { id: true },
          } },
        });
        if (!variant) throw missing();
        if (kind === 'STOCK' && variant.inventory.length) throw new ConflictException({ code: 'CONFLICT', message: 'This SKU is currently in stock.' });
        await tx.commerceWatch.create({ data: { userId, variantId, kind, quotedPrice: kind === 'PRICE' ? variant.salePrice : null } });
        return { response: await this.preferences(userId, tx) };
      },
    });
  }

  /** Commits the in-app inbox row and consumes its source subscription in one transaction. */
  async dispatch(now = new Date()) {
    return withSerializableRetry({
      isContention: isPrismaTransactionConflict,
      conflictMessage: 'Commerce alerts changed during dispatch.',
      operation: () => this.prisma.$transaction(async tx => {
        const settings = await this.settings(tx);
        const watches = settings.stockEnabled || settings.priceEnabled ? await tx.$queryRaw<{ id: string; userId: string; variantId: string; kind: CommerceWatchKind; slug: string; createdAt: Date }[]>`
          SELECT w.id, w."userId", w."variantId", w.kind, p.slug, w."createdAt"
          FROM "CommerceWatch" w
          JOIN "User" u ON u.id = w."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
          JOIN "ProductVariant" v ON v.id = w."variantId" AND v."isActive" AND v.status::text = 'ACTIVE'
          JOIN "Product" p ON p.id = v."productId" AND p.status::text = 'ACTIVE'
          WHERE (
            ${settings.priceEnabled} AND w.kind::text = 'PRICE' AND v."salePrice" < w."quotedPrice"
          ) OR (
            ${settings.stockEnabled} AND w.kind::text = 'STOCK' AND EXISTS (
              SELECT 1 FROM "InventoryBalance" b
              JOIN "Warehouse" h ON h.id = b."warehouseId" AND h."isActive"
              JOIN "WarehouseLocation" l ON l.id = b."locationId" AND l."isActive"
              WHERE b."variantId" = v.id AND b.available > 0
            )
          )
          ORDER BY w."createdAt", w.id LIMIT ${batch}` : [];
        if (watches.length) {
          await tx.inAppNotification.createMany({
            skipDuplicates: true,
            data: watches.map(watch => {
              const path = `/products/${encodeURIComponent(watch.slug)}`;
              return {
                userId: watch.userId, audience: 'CUSTOMER', kind: `COMMERCE_${watch.kind}`,
                title: watch.kind === 'STOCK' ? 'کالای انتخابی دوباره موجود شد' : 'قیمت کالای انتخابی کاهش یافت',
                body: 'قیمت و وضعیت فعلی کالا را در صفحهٔ محصول ببینید.',
                href: path.length <= 200 ? path : '/catalog',
                dedupKey: `commerce-watch:${watch.id}`,
              };
            }),
          });
          await this.newsletter?.queueAlerts(tx, watches.map(watch => ({
            userId: watch.userId, watchCreatedAt: watch.createdAt, sourceKey: `commerce-watch:${watch.kind}:${watch.variantId}:${watch.id}`,
            text: watch.kind === 'STOCK' ? 'اعلان موجودی کالای انتخابی را در حساب کاربری ببینید.'
              : 'اعلان قیمت کالای انتخابی را در حساب کاربری ببینید.',
          })), now);
          await tx.commerceWatch.deleteMany({ where: { id: { in: watches.map(watch => watch.id) } } });
        }

        if (settings.cartDelayMinutes === null) return watches.length;
        const cutoff = new Date(now.getTime() - settings.cartDelayMinutes * 60_000);
        const carts = await tx.$queryRaw<{ id: string; userId: string; version: number; updatedAt: Date }[]>`
          SELECT c.id, c.version, c."updatedAt", u.id AS "userId"
          FROM "Cart" c
          JOIN "Customer" a ON a.id = c."customerId" AND a.status::text = 'ACTIVE'
          JOIN "User" u ON u.id = a."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
          JOIN "CommerceAlertPreference" opt ON opt."userId" = u.id AND opt.cart
          WHERE c."updatedAt" <= ${cutoff} AND EXISTS (SELECT 1 FROM "CartItem" item WHERE item."cartId" = c.id)
            AND NOT EXISTS (
              SELECT 1 FROM "InAppNotification" n WHERE n."userId" = u.id AND n."dedupKey" = ('commerce-cart:' || c.id || ':' || c.version::text)
            )
          ORDER BY c."updatedAt", c.id LIMIT ${batch}`;
        if (carts.length) await tx.inAppNotification.createMany({
          skipDuplicates: true,
          data: carts.map(cart => ({
            userId: cart.userId, audience: 'CUSTOMER', kind: 'COMMERCE_CART',
            title: 'یادآوری سبد خرید', body: 'اقلامی برای بررسی در سبد خرید شما مانده است.',
            href: '/cart', dedupKey: `commerce-cart:${cart.id}:${cart.version}`,
          })),
        });
        if (carts.length) await this.newsletter?.queueAlerts(tx, carts.map(cart => ({
          userId: cart.userId, cartUpdatedAt: cart.updatedAt, sourceKey: `commerce-cart:${cart.id}:${cart.version}`,
          text: 'اقلامی برای بررسی در سبد خرید شما باقی مانده است.',
        })), now);
        return watches.length + carts.length;
      }, { isolationLevel: 'Serializable' }),
    });
  }
}
