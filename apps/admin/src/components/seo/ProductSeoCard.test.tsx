import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateProductSeo } from '@/lib/catalog/catalog-api';
import { ProductSeoCard } from './ProductSeoCard';

vi.mock('@/lib/catalog/catalog-api', () => ({
  createIdempotencyKey: () => 'product-seo-test-key',
  updateProductSeo: vi.fn(),
}));

const product = {
  id: 'product-1', slug: 'hinge', name: 'لولای کابینت', description: '<p>لولای آرام‌بند</p>',
  version: 4, seoTitle: null, seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null,
};

describe('product SEO card', () => {
  beforeEach(() => vi.mocked(updateProductSeo).mockReset());

  it('sends a versioned update only after an editor changes a field', async () => {
    const onServerProduct = vi.fn();
    vi.mocked(updateProductSeo).mockResolvedValue({ product: { ...product, version: 5, seoTitle: 'لولا آرام‌بند' } } as never);
    render(<ProductSeoCard product={product as never} canWrite onServerProduct={onServerProduct} />);
    expect(screen.getByRole('button', { name: 'ذخیرهٔ SEO کالا' })).toBeDisabled();
    expect(screen.getByLabelText('پیش‌نمایش تقریبی نتیجهٔ جستجو')).toHaveTextContent('لولای کابینت');
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان SEO' }), { target: { value: 'لولا آرام‌بند' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ SEO کالا' }));
    await waitFor(() => expect(updateProductSeo).toHaveBeenCalledWith('product-1', expect.objectContaining({ seoTitle: 'لولا آرام‌بند', expectedVersion: 4 }), 'product-seo-test-key'));
    await waitFor(() => expect(onServerProduct).toHaveBeenCalledWith(expect.objectContaining({ version: 5, seoTitle: 'لولا آرام‌بند' })));
  });

  it('keeps a failed save visible and permits a retry with the same idempotency key', async () => {
    vi.mocked(updateProductSeo).mockRejectedValueOnce(new Error('تداخل نسخه')).mockResolvedValueOnce({ product } as never);
    render(<ProductSeoCard product={product as never} canWrite onServerProduct={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'توضیح متا' }), { target: { value: 'مشخصات لولای کابینت' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ SEO کالا' }));
    expect(await screen.findByText('تداخل نسخه')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ SEO کالا' }));
    await waitFor(() => expect(updateProductSeo).toHaveBeenCalledTimes(2));
    expect(vi.mocked(updateProductSeo).mock.calls.map(call => call[2])).toEqual(['product-seo-test-key', 'product-seo-test-key']);
  });

  it('rejects saving when the product version is unavailable and hides writing controls for a reader', async () => {
    const { rerender } = render(<ProductSeoCard product={{ ...product, version: undefined } as never} canWrite onServerProduct={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان SEO' }), { target: { value: 'عنوان' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ SEO کالا' }));
    expect(await screen.findByText('نسخهٔ کالا در دسترس نیست. صفحه را بازخوانی کنید.')).toBeInTheDocument();
    expect(updateProductSeo).not.toHaveBeenCalled();
    rerender(<ProductSeoCard product={product as never} canWrite={false} onServerProduct={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'ذخیرهٔ SEO کالا' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'عنوان SEO' })).toBeDisabled();
  });
});
