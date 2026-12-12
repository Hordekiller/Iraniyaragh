import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ProductComplementsConfig, ProductComplementSummary, ProductComplementsUpdate } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { publicProductWhere } from './public-catalog-policy';

export const MAX_PRODUCT_COMPLEMENTS = 6;

const productSummary = { id: true, slug: true, name: true } as const;
const selectItems = {
  take: MAX_PRODUCT_COMPLEMENTS,
  orderBy: { position: 'asc' },
  select: { target: { select: productSummary } },
} satisfies Prisma.ProductComplementConfig$itemsArgs;

function missingProduct(): NotFoundException {
  return new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
}

@Injectable()
export class ProductComplementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: CatalogIdempotencyService,
    private readonly audit: AuditLogService,
  ) {}

  async readPublic(idOrSlug: string): Promise<ProductComplementSummary[]> {
    const product = await this.prisma.product.findFirst({
      where: { status: 'ACTIVE', ...publicProductWhere, urlKeys: { some: { key: idOrSlug } } },
      select: {
        complementConfig: { select: { items: {
          ...selectItems,
          where: { target: { ...publicProductWhere, status: 'ACTIVE' } },
        } } },
      },
    });
    if (!product) throw missingProduct();
    return product.complementConfig?.items.map(item => item.target) ?? [];
  }

  async readAdmin(productId: string): Promise<ProductComplementsConfig> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { complementConfig: { select: { version: true, items: selectItems } } },
    });
    if (!product) throw missingProduct();
    return {
      version: product.complementConfig?.version ?? 0,
      items: product.complementConfig?.items.map(item => item.target) ?? [],
    };
  }

  async replace(productId: string, actorId: string, key: string, input: ProductComplementsUpdate): Promise<ProductComplementsConfig> {
    if (input.productIds.length > MAX_PRODUCT_COMPLEMENTS || input.productIds.includes(productId) || new Set(input.productIds).size !== input.productIds.length) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Select distinct complementary products other than the source product.' });
    }
    return this.idempotency.run({
      actorId,
      scope: 'catalog.product.complements.replace',
      key,
      payload: { productId, ...input },
      execute: async tx => {
        const source = await tx.product.findUnique({
          where: { id: productId },
          select: { status: true, complementConfig: { select: { version: true, items: selectItems } } },
        });
        if (!source) throw missingProduct();
        if (source.status === 'ARCHIVED') throw new ConflictException({ code: 'CONFLICT', message: 'An archived product cannot be edited.' });
        const existing = source.complementConfig;
        const version = existing?.version ?? 0;
        if (version !== input.expectedVersion) {
          throw new ConflictException({ code: 'STALE_VERSION', message: 'Complementary products changed. Reload before saving.' });
        }
        const targets = await tx.product.findMany({
          where: { id: { in: input.productIds }, ...publicProductWhere, status: 'ACTIVE' },
          select: productSummary,
        });
        if (targets.length !== input.productIds.length) {
          throw new BadRequestException({ code: 'INVALID_REFERENCE', message: 'A complementary product is unavailable.' });
        }
        const targetById = new Map(targets.map(target => [target.id, target]));
        const items = input.productIds.map(id => targetById.get(id)!);
        const before = existing?.items.map(item => item.target.id) ?? [];
        if (before.length === input.productIds.length && before.every((id, i) => id === input.productIds[i])) {
          return { response: { version, items } };
        }
        const updated = existing
          ? await tx.productComplementConfig.updateMany({
              where: { productId, version },
              data: { version: { increment: 1 } },
            })
          : await tx.productComplementConfig.createMany({ data: { productId }, skipDuplicates: true });
        if (!updated.count) {
          throw new ConflictException({ code: 'STALE_VERSION', message: 'Complementary products changed. Reload before saving.' });
        }
        const nextVersion = version + 1;
        await tx.productComplement.deleteMany({ where: { sourceId: productId } });
        if (items.length) {
          await tx.productComplement.createMany({
            data: items.map((target, position) => ({ sourceId: productId, targetId: target.id, position })),
          });
        }
        await this.audit.record({
          actorId,
          action: 'catalog.product.complements_replaced',
          entityType: 'Product',
          entityId: productId,
          requestId: getRequestId(),
          before: { version, productIds: before },
          after: { version: nextVersion, productIds: input.productIds },
        }, tx);
        return { response: { version: nextVersion, items }, resourceType: 'Product', resourceId: productId };
      },
    });
  }
}
