import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrandSummary, ProductDetail } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { ProductBrandEditor } from '../ProductBrandEditor';

const mocks = vi.hoisted(() => ({
  listBrands: vi.fn(), getProduct: vi.fn(), updateProductBrand: vi.fn(), createIdempotencyKey: vi.fn(() => 'brand-command-key'),
}));
vi.mock('@/lib/catalog/catalog-api', () => mocks);

const initialBrand: BrandSummary = { id: 'country', name: 'چینی', slug: 'chinese', productCount: 1 };
const verified: BrandSummary = { id: 'verified-brand', name: 'برند واقعی', slug: 'verified', productCount: 1 };
const product: ProductDetail = {
  id: 'product-1', name: 'کالای نمونه', slug: 'test-product', status: 'PUBLISHED', version: 3,
  brandId: initialBrand.id, brand: initialBrand, categoryId: null, category: null, variants: [], description: null,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
};
const cleared = { ...product, brandId: null, brand: null, version: 4 };

function renderEditor(canWrite = true) {
  const onServerProduct = vi.fn();
  const view = render(<ProductBrandEditor product={product} canWrite={canWrite} onServerProduct={onServerProduct} />);
  return { onServerProduct, ...view };
}
async function openAndSelect(value: string) {
  fireEvent.click(screen.getByRole('button', { name: 'اصلاح برند کالا' }));
  const field = await screen.findByLabelText('برند صحیح');
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value } });
  return screen.getByRole('button', { name: 'تأیید و ذخیرهٔ برند' });
}
function error(code: string, statusCode: number) {
  return new ApiClientError({ code, statusCode, message: 'خطای آزمون', requestId: 'synthetic' });
}

describe('ProductBrandEditor', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.listBrands.mockResolvedValue([initialBrand, verified]);
    mocks.createIdempotencyKey.mockReturnValue('brand-command-key');
    mocks.updateProductBrand.mockResolvedValue({ product: cleared });
    mocks.getProduct.mockResolvedValue({ product: cleared });
  });
  it('does not expose a write or load a brand list for a read-only viewer', () => {
    renderEditor(false);
    expect(screen.queryByRole('button', { name: 'اصلاح برند کالا' })).not.toBeInTheDocument();
    expect(mocks.listBrands).not.toHaveBeenCalled();
  });
  it('requires an explicit change and submits null without changing any other fields', async () => {
    const { onServerProduct } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'اصلاح برند کالا' }));
    const field = await screen.findByLabelText('برند صحیح');
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue(initialBrand.id);
    const button = screen.getByRole('button', { name: 'تأیید و ذخیرهٔ برند' });
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: '' } });
    expect(mocks.updateProductBrand).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledWith(cleared));
    expect(mocks.updateProductBrand).toHaveBeenCalledExactlyOnceWith(product.id, { brandId: null, expectedVersion: 3 }, 'brand-command-key');
    expect(mocks.getProduct).toHaveBeenCalledWith(product.id);
  });
  it('retries an ambiguous command with the same version, selected existing brand and key', async () => {
    mocks.updateProductBrand.mockRejectedValueOnce(new Error('network timeout'));
    const { onServerProduct } = renderEditor();
    fireEvent.click(await openAndSelect(verified.id));
    const retry = await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' });
    expect(screen.getByLabelText('برند صحیح')).toBeDisabled();
    fireEvent.click(retry);
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledOnce());
    expect(mocks.createIdempotencyKey).toHaveBeenCalledOnce();
    expect(mocks.updateProductBrand.mock.calls).toEqual([
      [product.id, { brandId: verified.id, expectedVersion: 3 }, 'brand-command-key'],
      [product.id, { brandId: verified.id, expectedVersion: 3 }, 'brand-command-key'],
    ]);
  });
  it('requires reading the current product before editing after a stale response', async () => {
    mocks.updateProductBrand.mockRejectedValueOnce(error('STALE_VERSION', 409));
    const { onServerProduct } = renderEditor();
    fireEvent.click(await openAndSelect(''));
    const refresh = await screen.findByRole('button', { name: 'دریافت وضعیت فعلی کالا' });
    expect(screen.queryByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' })).not.toBeInTheDocument();
    fireEvent.click(refresh);
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledWith(cleared));
    expect(mocks.updateProductBrand).toHaveBeenCalledOnce();
  });
  it('blocks campaign conflicts and asks the operator to review without automatically changing a campaign', async () => {
    mocks.updateProductBrand.mockRejectedValueOnce(error('UNPROCESSABLE', 422));
    renderEditor();
    fireEvent.click(await openAndSelect(''));
    expect(await screen.findByText(/کمپین تخفیف مرتبط ممکن نیست/)).toBeVisible();
    expect(mocks.getProduct).not.toHaveBeenCalled();
    expect(mocks.updateProductBrand).toHaveBeenCalledOnce();
  });
  it('preserves the form on a fresh-MFA challenge without automatically replaying a write', async () => {
    mocks.updateProductBrand.mockRejectedValueOnce(error('AUTH_REAUTHENTICATION_REQUIRED', 401));
    renderEditor();
    fireEvent.click(await openAndSelect(''));
    expect(await screen.findByText(/تأیید تازهٔ رمز عبور/)).toBeVisible();
    expect(screen.getByLabelText('برند صحیح')).toHaveValue('');
    expect(mocks.updateProductBrand).toHaveBeenCalledOnce();
  });
  it('retries a failed brand-list read before permitting any mutation', async () => {
    mocks.listBrands.mockRejectedValueOnce(new Error('unavailable'));
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'اصلاح برند کالا' }));
    fireEvent.click(await screen.findByRole('button', { name: 'بارگیری دوبارهٔ برندها' }));
    await waitFor(() => expect(screen.getByLabelText('برند صحیح')).toBeEnabled());
    expect(mocks.updateProductBrand).not.toHaveBeenCalled();
  });
  it('does not resend a committed mutation if the follow-up fresh read failed', async () => {
    mocks.getProduct.mockRejectedValueOnce(new Error('network timeout'));
    const { onServerProduct } = renderEditor();
    fireEvent.click(await openAndSelect(''));
    fireEvent.click(await screen.findByRole('button', { name: 'دریافت وضعیت فعلی کالا' }));
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledOnce());
    expect(mocks.updateProductBrand).toHaveBeenCalledOnce();
    expect(mocks.getProduct).toHaveBeenCalledTimes(2);
  });
});
