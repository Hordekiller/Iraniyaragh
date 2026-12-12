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

  it('rejects inaccessible accounts and prevents malformed names from reaching an idempotent write', async () => {
    const run = vi.fn();
    const service = new CustomerProjectsService({ customer: { findFirst: vi.fn().mockResolvedValue(null) } } as never, { run } as never);
    await expect(service.list('missing')).rejects.toMatchObject({ status: 404 });
    await expect(service.save('missing', 'test-key', { title: '  ', cartVersion: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(service.save('missing', 'test-key', { title: 'name\u0000', cartVersion: 1 })).rejects.toMatchObject({ status: 400 });
    expect(run).not.toHaveBeenCalled();
  });
});
