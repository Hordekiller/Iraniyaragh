import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CreateCustomerProject, CustomerProject, DuplicateCustomerProject, SaveCustomerProject, UpdateCustomerProject } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { publicProductWhere } from '../catalog/public-catalog-policy';
import { MAX_CART_LINES } from './cart.constants';
import { validateCartQuantity } from './cart-runtime';

const MAX_PROJECTS = 25;
const selectProject = {
  id: true, title: true, version: true, updatedAt: true,
  items: {
    orderBy: { variantId: 'asc' },
    take: MAX_CART_LINES,
    select: { quantity: true, variant: { select: {
      id: true, sku: true, title: true, isActive: true, status: true,
      product: { select: { slug: true, name: true, status: true } },
    } } },
  },
} satisfies Prisma.CustomerProjectListSelect;

type ProjectRow = Prisma.CustomerProjectListGetPayload<{ select: typeof selectProject }>;

function missing() {
  return new NotFoundException({ code: 'NOT_FOUND', message: 'Customer or project not found.' });
}
function stale() {
  return new ConflictException({ code: 'STALE_VERSION', message: 'Reload the current list before changing it.' });
}
function titleOf(raw: string) {
  const title = raw.trim();
  if (!title || title.length > 100 || /\p{Cc}/u.test(title)) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid project title.' });
  return title;
}

function projectView(row: ProjectRow): CustomerProject {
  return {
    id: row.id, title: row.title, version: row.version, updatedAt: row.updatedAt.toISOString(),
    items: row.items.map(({ variant, quantity }) => ({
      variantId: variant.id, quantity, sku: variant.sku, title: variant.title || variant.product.name,
      productSlug: variant.isActive && variant.status === 'ACTIVE' && variant.product.status === 'ACTIVE' ? variant.product.slug : null,
    })),
  };
}

@Injectable()
export class CustomerProjectsService {
  constructor(private readonly prisma: PrismaService, private readonly idempotency: CatalogIdempotencyService) {}

  async list(userId: string): Promise<CustomerProject[]> {
    const customer = await this.customer(userId, this.prisma);
    const projects = await this.prisma.customerProjectList.findMany({
      where: { customerId: customer.id },
      select: selectProject,
      take: MAX_PROJECTS,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    return projects.map(projectView);
  }

  async save(userId: string, key: string, input: SaveCustomerProject): Promise<CustomerProject> {
    const title = titleOf(input.title);
    return this.idempotency.run({
      actorId: userId, scope: 'customer.projects.save-cart', key, payload: { title, cartVersion: input.cartVersion },
      execute: async tx => {
        const customer = await this.customer(userId, tx);
        const cart = await tx.cart.findUnique({
          where: { customerId: customer.id },
          select: { version: true, items: { select: { variantId: true, quantity: true }, take: MAX_CART_LINES } },
        });
        if (!cart || !cart.items.length) throw new UnprocessableEntityException({ code: 'CART_EMPTY', message: 'Cart is empty.' });
        if (cart.version !== input.cartVersion) throw stale();
        return { response: await this.createProject(tx, customer.id, title, cart.items) };
      },
    });
  }

  async create(userId: string, key: string, input: CreateCustomerProject): Promise<CustomerProject> {
    const title = titleOf(input.title);
    const ids = this.validateItems(input.items);
    return this.idempotency.run({
      actorId: userId, scope: 'customer.projects.create-named', key, payload: { title, items: input.items },
      execute: async tx => {
        const customer = await this.customer(userId, tx);
        await this.requirePublicItems(tx, ids);
        return { response: await this.createProject(tx, customer.id, title, input.items) };
      },
    });
  }

  async duplicate(userId: string, id: string, key: string, input: DuplicateCustomerProject): Promise<CustomerProject> {
    const title = titleOf(input.title);
    return this.idempotency.run({
      actorId: userId, scope: 'customer.projects.duplicate', key, payload: { id, expectedVersion: input.expectedVersion, title },
      execute: async tx => {
        const customer = await this.customer(userId, tx);
        const source = await tx.customerProjectList.findFirst({ where: { id, customerId: customer.id }, select: selectProject });
        if (!source) throw missing();
        if (source.version !== input.expectedVersion) throw stale();
        const items = source.items.map(({ variant, quantity }) => ({ variantId: variant.id, quantity }));
        return { response: await this.createProject(tx, customer.id, title, items) };
      },
    });
  }

  async update(userId: string, id: string, key: string, input: UpdateCustomerProject): Promise<CustomerProject> {
    const title = titleOf(input.title);
    const ids = this.validateItems(input.items);
    return this.idempotency.run({
      actorId: userId, scope: 'customer.projects.update', key, payload: { id, ...input, title },
      execute: async tx => {
        const customer = await this.customer(userId, tx);
        const row = await tx.customerProjectList.findFirst({ where: { id, customerId: customer.id }, select: selectProject });
        if (!row) throw missing();
        if (row.version !== input.expectedVersion) throw stale();
        const existing = new Set(row.items.map(item => item.variant.id));
        const newIds = ids.filter(variantId => !existing.has(variantId));
        await this.requirePublicItems(tx, newIds);
        const updated = await tx.customerProjectList.updateMany({
          where: { id, customerId: customer.id, version: row.version },
          data: { title, version: { increment: 1 } },
        });
        if (!updated.count) throw stale();
        await tx.customerProjectItem.deleteMany({ where: { projectId: id } });
        if (input.items.length) await tx.customerProjectItem.createMany({ data: input.items.map(item => ({ projectId: id, ...item })) });
        return { response: projectView(await tx.customerProjectList.findUniqueOrThrow({ where: { id }, select: selectProject })) };
      },
    });
  }

  async remove(userId: string, id: string, key: string, expectedVersion: number) {
    return this.idempotency.run({
      actorId: userId, scope: 'customer.projects.remove', key, payload: { id, expectedVersion },
      execute: async tx => {
        const customer = await this.customer(userId, tx);
        const row = await tx.customerProjectList.findFirst({ where: { id, customerId: customer.id }, select: { version: true } });
        if (!row) throw missing();
        if (row.version !== expectedVersion) throw stale();
        const removed = await tx.customerProjectList.deleteMany({ where: { id, customerId: customer.id, version: expectedVersion } });
        if (!removed.count) throw stale();
        return { response: { id } };
      },
    });
  }

  private validateItems(items: CreateCustomerProject['items']) {
    const ids = items.map(item => item.variantId);
    if (ids.length > MAX_CART_LINES || new Set(ids).size !== ids.length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Project items must be distinct.' });
    for (const item of items) validateCartQuantity(item.quantity);
    return ids;
  }

  private async requirePublicItems(tx: Prisma.TransactionClient, ids: string[]) {
    if (ids.length && await tx.productVariant.count({
      where: { id: { in: ids }, isActive: true, status: 'ACTIVE', product: { ...publicProductWhere, status: 'ACTIVE' } },
    }) !== ids.length) throw new NotFoundException({ code: 'SKU_NOT_FOUND', message: 'A product is unavailable.' });
  }

  private async createProject(tx: Prisma.TransactionClient, customerId: string, title: string, items: { variantId: string; quantity: number }[]) {
    if (await tx.customerProjectList.count({ where: { customerId } }) >= MAX_PROJECTS) {
      throw new ConflictException({ code: 'CUSTOMER_PROJECT_LIMIT_REACHED', message: 'Remove a saved project before saving another.' });
    }
    const row = await tx.customerProjectList.create({
      data: { customerId, title, ...(items.length ? { items: { createMany: { data: items } } } : {}) },
      select: selectProject,
    });
    return projectView(row);
  }

  private async customer(userId: string, db: Prisma.TransactionClient) {
    const customer = await db.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { id: true } });
    if (!customer) throw missing();
    return customer;
  }
}
