import { describe, expect, it, vi } from 'vitest';
import { CustomerProjectsService } from './customer-projects.service';

describe('customer project lists', () => {
  it('returns the named list and only links to active products', async () => {
    const updatedAt = new Date('2026-12-12T00:00:00Z');
    const findMany = vi.fn().mockResolvedValue([{
      id: 'list', title: 'کابینت آشپزخانه', version: 1, updatedAt,
      items: [
        { quantity: 2, variant: { id: 'sku-a', sku: 'A', title: null, isActive: true, status: 'ACTIVE',
          product: { slug: 'hinge', name: 'لولا', status: 'ACTIVE' } } },
        { quantity: 1, variant: { id: 'sku-b', sku: 'B', title: 'ریل', isActive: false, status: 'ARCHIVED',
          product: { slug: 'slide', name: 'ریل کشو', status: 'ACTIVE' } } },
      ],
    }]);
    const service = new CustomerProjectsService({
      customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer' }) }, customerProjectList: { findMany },
    } as never, {} as never);
    await expect(service.list('customer-user')).resolves.toEqual([{
      id: 'list', title: 'کابینت آشپزخانه', version: 1, updatedAt: updatedAt.toISOString(),
      items: [{ variantId: 'sku-a', quantity: 2, sku: 'A', title: 'لولا', productSlug: 'hinge' },
        { variantId: 'sku-b', quantity: 1, sku: 'B', title: 'ریل', productSlug: null }],
    }]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { customerId: 'customer' } }));
  });

  it('creates a named list for the authenticated customer without touching the cart', async () => {
    const updatedAt = new Date('2026-12-12T00:00:00Z');
    const create = vi.fn().mockResolvedValue({
      id: 'list', title: 'یراق آشپزخانه', version: 1, updatedAt,
      items: [{ quantity: 12, variant: { id: 'chosen-variant', sku: 'A', title: '۱۶ میل',
        isActive: true, status: 'ACTIVE', product: { slug: 'hinge', name: 'لولا', status: 'ACTIVE' } } }],
    });
    const tx = {
      customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-a' }) },
      productVariant: { count: vi.fn().mockResolvedValue(1) },
      customerProjectList: { count: vi.fn().mockResolvedValue(0), create },
    };
    const run = vi.fn(async (command: { execute: (transaction: typeof tx) => Promise<{ response: unknown }> }) => (await command.execute(tx)).response);
    const service = new CustomerProjectsService(tx as never, { run } as never);
    const item = { variantId: 'chosen-variant', quantity: 12 };
    await expect(service.create('principal-a', 'idempotency-key', { title: '  یراق آشپزخانه  ', items: [item] })).resolves.toMatchObject({ title: 'یراق آشپزخانه', items: [item] });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'principal-a', scope: 'customer.projects.create-named', key: 'idempotency-key' }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: { customerId: 'customer-a', title: 'یراق آشپزخانه', items: { createMany: { data: [item] } } } }));
    tx.productVariant.count.mockResolvedValue(0);
    await expect(service.create('principal-a', 'different-key', { title: 'نامعتبر', items: [item] })).rejects.toMatchObject({ status: 404 });
    expect(create).toHaveBeenCalledOnce();
  });

  it('rejects inaccessible accounts and prevents malformed names from reaching an idempotent write', async () => {
    const run = vi.fn();
    const service = new CustomerProjectsService({ customer: { findFirst: vi.fn().mockResolvedValue(null) } } as never, { run } as never);
    await expect(service.list('missing')).rejects.toMatchObject({ status: 404 });
    await expect(service.save('missing', 'test-key', { title: '  ', cartVersion: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(service.save('missing', 'test-key', { title: 'name\u0000', cartVersion: 1 })).rejects.toMatchObject({ status: 400 });
    expect(run).not.toHaveBeenCalled();
  });
});
