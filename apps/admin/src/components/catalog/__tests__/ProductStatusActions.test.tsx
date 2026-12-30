import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ProductListItem } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { changeProductStatus, createIdempotencyKey } from '@/lib/catalog/catalog-api';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { ProductStatusActions } from '../ProductStatusActions';

vi.mock('@/lib/catalog/catalog-api', () => ({
  changeProductStatus: vi.fn(),
  createIdempotencyKey: vi.fn((prefix: string) => `${prefix}-test-key`),
}));

const baseProduct: ProductListItem = {
  id: 'p1',
  name: 'قفل دستگیره‌ای',
  slug: 'lock-handle',
  status: 'PUBLISHED',
  brandId: null,
  categoryId: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function renderActions(product: ProductListItem, onChanged = vi.fn()) {
  return {
    onChanged,
    ...render(
      <FeedbackProvider>
        <ProductStatusActions product={product} onChanged={onChanged} />
      </FeedbackProvider>,
    ),
  };
}

function openMenu(product: ProductListItem) {
  fireEvent.click(screen.getByRole('button', { name: `اقدامات ${product.name}` }));
}

describe('ProductStatusActions', () => {
  it('offers unpublish and archive for a published product', () => {
    renderActions(baseProduct);
    openMenu(baseProduct);

    const list = within(screen.getByRole('menu'));
    expect(list.getByText('افزودن به پیش‌نویس')).toBeInTheDocument();
    expect(list.getByText('بایگانی')).toBeInTheDocument();
    expect(list.queryByText('انتشار')).not.toBeInTheDocument();
  });

  it('offers publish for a draft product but no unpublish option', () => {
    renderActions({ ...baseProduct, status: 'DRAFT' });
    openMenu({ ...baseProduct, status: 'DRAFT' });

    expect(screen.getByText('انتشار')).toBeInTheDocument();
    expect(screen.queryByText('افزودن به پیش‌نویس')).not.toBeInTheDocument();
  });

  it('sends the archive command and reports success', async () => {
    const onChanged = vi.fn();
    vi.mocked(changeProductStatus).mockResolvedValue({
      product: { ...baseProduct, status: 'ARCHIVED' },
    } as never);
    renderActions(baseProduct, onChanged);
    openMenu(baseProduct);
    fireEvent.click(screen.getByText('بایگانی'));

    await waitFor(() => expect(changeProductStatus).toHaveBeenCalledWith('p1', 'archive', expect.any(String)));
    expect(await screen.findByText(/وضعیت «قفل دستگیره‌ای» به «بایگانی‌شده» تغییر کرد/)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    [503, 'INTERNAL_ERROR', '12345678-1234-4abc-8def-123456789abc', true],
    [500, 'INTERNAL_ERROR', 'untrusted-reference', false],
    [599, 'UNPROCESSABLE', '12345678-1234-1abc-8def-123456789abc', false],
  ] as const)('keeps a %i status change uncertain in both alerts and reuses the key on manual retry', async (statusCode, code, requestId, safe) => {
    const onChanged = vi.fn();
    const change = vi.mocked(changeProductStatus);
    change.mockRejectedValue(new ApiClientError({ code, statusCode, requestId, message: 'synthetic raw detail' }));
    render(
      <FeedbackProvider>
        <ProductStatusActions inline product={{ ...baseProduct, status: 'DRAFT' }} onChanged={onChanged} />
      </FeedbackProvider>,
    );

    const publish = screen.getByRole('button', { name: 'انتشار' });
    fireEvent.click(publish);
    const guidance = 'نتیجهٔ تغییر وضعیت مشخص نیست. پیش از تلاش دوباره، وضعیت فعلی کالا را بررسی کنید.';
    const expected = safe ? guidance + ' کد پیگیری \u2066' + requestId + '\u2069' : guidance;
    expect((await screen.findByRole('alert')).textContent).toBe(expected);
    expect((await screen.findByRole('status')).textContent).toBe(expected);
    expect(change).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(publish);
    await waitFor(() => expect(publish).toBeEnabled());
    expect(change).toHaveBeenCalledTimes(2);
    expect(createIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[1]).toEqual(change.mock.calls[0]);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it.each([
    ['MEDIA_PRIMARY_REQUIRED', 'برای انتشار، در «مدیریت رسانه» یک تصویر اصلی بارگذاری کنید و منتظر وضعیت آماده بمانید.'],
    ['ATTRIBUTE_OPTION_INVALID', 'مقادیر ویژگی‌های اجباری را برای تمام SKUهای فعال ذخیره کنید.'],
    ['UNPROCESSABLE', 'برای انتشار، حداقل یک SKU فعال لازم است.'],
  ] as const)('shows actionable guidance in both alerts when publishing is rejected with %s', async (code, guidance) => {
    const onChanged = vi.fn();
    vi.mocked(changeProductStatus).mockRejectedValueOnce(new ApiClientError({
      statusCode: 422, code, message: 'Server validation detail', requestId: '12345678-1234-4abc-8def-123456789abc',
    }));
    render(
      <FeedbackProvider>
        <ProductStatusActions inline product={{ ...baseProduct, status: 'DRAFT' }} onChanged={onChanged} />
      </FeedbackProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'انتشار' }));

    expect((await screen.findByRole('alert')).textContent).toBe(guidance);
    expect((await screen.findByRole('status')).textContent).toBe(guidance);
    expect(changeProductStatus).toHaveBeenCalledTimes(1);
    expect(changeProductStatus).toHaveBeenCalledWith('p1', 'publish', expect.any(String));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('shows the API error message and does not refresh on failure', async () => {
    const onChanged = vi.fn();
    vi.mocked(changeProductStatus).mockRejectedValue(
      new ApiClientError({ code: 'CONFLICT', message: 'قفل نامعتبر', requestId: 'r', statusCode: 409 }),
    );
    renderActions(baseProduct, onChanged);
    openMenu(baseProduct);
    fireEvent.click(screen.getByText('افزودن به پیش‌نویس'));

    expect(await screen.findByText('قفل نامعتبر')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('shows a generic message for unexpected failures', async () => {
    vi.mocked(changeProductStatus).mockRejectedValue(new Error('boom'));
    renderActions(baseProduct);
    openMenu(baseProduct);
    fireEvent.click(screen.getByText('بایگانی'));

    expect(await screen.findByText('تغییر وضعیت ناموفق بود؛ دوباره تلاش کنید.')).toBeInTheDocument();
  });
});
