import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BrandSummary } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { createBrand, updateBrand } from '@/lib/catalog/catalog-api';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { BrandDialog } from '../BrandDialog';

vi.mock('@/lib/catalog/catalog-api', () => ({
  createBrand: vi.fn(),
  updateBrand: vi.fn(),
  createIdempotencyKey: (prefix: string) => `${prefix}-test-key`,
}));

const brand: BrandSummary = { id: 'b1', name: 'آبان لک', slug: 'abanlock', productCount: 3 };
const imageFields = { imageAssetId: null, imageAlt: '', shopOrder: 0, shopFeatured: false };
const seoFields = { seoTitle: null, seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null, seoIntro: '' };

function renderDialog(props: Partial<React.ComponentProps<typeof BrandDialog>> = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const result = render(
    <FeedbackProvider>
      <BrandDialog open onClose={onClose} onSaved={onSaved} {...props} />
    </FeedbackProvider>,
  );
  return { onClose, onSaved, ...result };
}

describe('BrandDialog', () => {
  it('creates a brand with trimmed name and slug', async () => {
    vi.mocked(createBrand).mockResolvedValue({ brand: { ...brand, productCount: 0 } } as never);
    const { onClose, onSaved } = renderDialog();
    expect(screen.getByText('برند جدید')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/نام برند/), { target: { value: '  آبان   ' } });
    fireEvent.change(screen.getByLabelText(/شناسهٔ یکتا/), { target: { value: 'Ab an lock' } });
    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));

    await waitFor(() => expect(createBrand).toHaveBeenCalledWith({ ...imageFields, ...seoFields, name: 'آبان', slug: 'ab-an-lock' }, expect.any(String)));
    expect(await screen.findByText(/برند «آبان» ساخته شد/)).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1', slug: 'abanlock' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prefills and updates an existing brand', async () => {
    vi.mocked(updateBrand).mockResolvedValue({ brand } as never);
    renderDialog({ brand });

    expect((screen.getByLabelText(/نام برند/) as HTMLInputElement).value).toBe('آبان لک');
    expect(screen.getByLabelText(/شناسهٔ یکتا/)).toHaveAttribute('readonly');
    expect(screen.getByText('نشانی عمومی برند پس از ایجاد ثابت می‌ماند.')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'ذخیرهٔ تغییرات' });
    fireEvent.click(button);

    await waitFor(() => expect(updateBrand).toHaveBeenCalledWith('b1', { ...imageFields, ...seoFields, name: 'آبان لک' }));
  });

  it('edits metadata of a persisted Unicode brand without submitting a slug', async () => {
    const legacy = { ...brand, name: 'امیت', slug: 'امیت' };
    vi.mocked(updateBrand).mockResolvedValue({ brand: legacy } as never);
    renderDialog({ brand: legacy });
    const slug = screen.getByLabelText(/شناسهٔ یکتا/);
    expect(slug).toHaveValue('امیت');
    expect(slug).toHaveAttribute('readonly');
    fireEvent.change(screen.getByLabelText('معرفی کوتاه برند'), { target: { value: 'معرفی تازه' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ تغییرات' }));
    await waitFor(() => expect(updateBrand).toHaveBeenCalledWith('b1', { ...imageFields, ...seoFields, seoIntro: 'معرفی تازه', name: 'امیت' }));
    expect(screen.queryByText('شناسه فقط شامل a-z، عدد و خط تیره (-) باشد.')).not.toBeInTheDocument();
  });

  it('rejects a forged slug change even during an edit', () => {
    renderDialog({ brand: { ...brand, slug: 'امیت' } });
    fireEvent.change(screen.getByLabelText(/شناسهٔ یکتا/), { target: { value: 'renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ تغییرات' }));
    expect(screen.getByText('نشانی عمومی برند قابل تغییر نیست.')).toBeInTheDocument();
    expect(updateBrand).not.toHaveBeenCalled();
  });

  it('reuses the idempotency key after an ambiguous create failure', async () => {
    vi.mocked(createBrand)
      .mockRejectedValueOnce(new Error('network lost'))
      .mockResolvedValueOnce({ brand: { ...brand, productCount: 0 } } as never);
    renderDialog();
    fireEvent.change(screen.getByLabelText(/نام برند/), { target: { value: 'آبان' } });
    fireEvent.change(screen.getByLabelText(/شناسهٔ یکتا/), { target: { value: 'abanlock' } });

    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));
    await waitFor(() => expect(createBrand).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));
    await waitFor(() => expect(createBrand).toHaveBeenCalledTimes(2));

    expect(vi.mocked(createBrand).mock.calls[0][1]).toBe(vi.mocked(createBrand).mock.calls[1][1]);
  });

  it('validates required fields before submitting', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));

    expect(screen.getByText('نام برند الزامی است.')).toBeInTheDocument();
    expect(screen.getByText('شناسه (Slug) الزامی است.')).toBeInTheDocument();
    expect(createBrand).not.toHaveBeenCalled();
  });

  it('rejects an invalid slug and shows the API error', async () => {
    vi.mocked(createBrand).mockRejectedValue(
      new ApiClientError({ code: 'CONFLICT', message: 'اسلاگ تکراری است', requestId: 'r', statusCode: 409 }),
    );
    renderDialog();

    fireEvent.change(screen.getByLabelText(/نام برند/), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText(/شناسهٔ یکتا/), { target: { value: 'Bad Slug?' } });
    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));
    expect(screen.getByText('شناسه فقط شامل a-z، عدد و خط تیره (-) باشد.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/شناسهٔ یکتا/), { target: { value: 'good-slug' } });
    fireEvent.click(screen.getByRole('button', { name: 'ساخت برند' }));

    expect(await screen.findByText('اسلاگ تکراری است')).toBeInTheDocument();
  });
});
