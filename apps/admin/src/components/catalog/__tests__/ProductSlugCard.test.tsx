import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ProductDetail } from '@iranyaragh/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, ApiNetworkError } from '@/lib/api/client';
import { createIdempotencyKey, getProduct, updateProductSlug } from '@/lib/catalog/catalog-api';
import { ProductSlugCard } from '../ProductSlugCard';

vi.mock('@/lib/catalog/catalog-api', () => ({
  createIdempotencyKey: vi.fn(() => 'product-slug-command'),
  getProduct: vi.fn(),
  updateProductSlug: vi.fn(),
}));

const product: ProductDetail = {
  id: 'p1', name: 'قفل', slug: 'lock', version: 3, status: 'PUBLISHED', description: null,
  brand: null, brandId: null, category: null, categoryId: null, variants: [],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const updated = { ...product, slug: 'new-lock', version: 4 };

function openConfirmation() {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: updated.slug } });
  fireEvent.click(screen.getByRole('button', { name: 'بررسی تغییر آدرس' }));
  return screen.getByRole('button', { name: 'تأیید و ذخیره' });
}

describe('ProductSlugCard', () => {
  beforeEach(() => {
    vi.mocked(updateProductSlug).mockReset();
    vi.mocked(getProduct).mockReset();
  });

  it('shows the current URL without edit access', () => {
    render(<ProductSlugCard product={product} canWrite={false} onServerProduct={vi.fn()} />);
    expect(screen.getByText('/products/lock')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('waits for confirmation and refreshes the server product after a successful retry', async () => {
    const onServerProduct = vi.fn();
    vi.mocked(updateProductSlug).mockRejectedValueOnce(new ApiNetworkError('offline')).mockResolvedValueOnce({ product: updated });
    vi.mocked(getProduct).mockResolvedValueOnce({ product: updated });
    render(<ProductSlugCard product={product} canWrite onServerProduct={onServerProduct} />);
    const confirmation = openConfirmation();
    expect(updateProductSlug).not.toHaveBeenCalled();
    fireEvent.click(confirmation);
    const retry = await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' });
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(onServerProduct).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledWith(updated));
    const command = [product.id, { slug: updated.slug, expectedVersion: 3 }, 'product-slug-command'];
    expect(updateProductSlug).toHaveBeenNthCalledWith(1, ...command);
    expect(updateProductSlug).toHaveBeenNthCalledWith(2, ...command);
    expect(createIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(getProduct).toHaveBeenCalledWith(product.id);
  });

  it.each([
    ['DUPLICATE_SLUG', 409, /این آدرس قبلاً/u],
    ['STALE_VERSION', 409, /اطلاعات کالا تغییر کرده/u],
    ['FORBIDDEN', 403, /مجوز یا نشست معتبر/u],
  ] as const)('localizes %s and does not report success', async (code, statusCode, message) => {
    const onServerProduct = vi.fn();
    vi.mocked(updateProductSlug).mockRejectedValueOnce(new ApiClientError({ code, statusCode, message: code, requestId: 'test' }));
    render(<ProductSlugCard product={product} canWrite onServerProduct={onServerProduct} />);
    fireEvent.click(openConfirmation());
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onServerProduct).not.toHaveBeenCalled();
    if (code === 'STALE_VERSION') expect(screen.getByRole('button', { name: 'دریافت وضعیت فعلی کالا' })).toBeEnabled();
    if (code === 'DUPLICATE_SLUG') expect(screen.getByRole('textbox')).toBeEnabled();
  });
});
