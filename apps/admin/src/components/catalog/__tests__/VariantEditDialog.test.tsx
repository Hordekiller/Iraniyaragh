import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import type { ProductVariant } from '@iranyaragh/contracts';
import { VariantEditDialog } from '../VariantEditDialog';
import { ApiClientError } from '@/lib/api/client';

const mocks = vi.hoisted(() => ({
  updateVariant: vi.fn(),
}));

vi.mock('@/lib/catalog/catalog-api', () => ({
  updateVariant: mocks.updateVariant,
}));

const variant: ProductVariant = {
  id: 'v1',
  sku: 'LOCK-RED-M',
  title: 'قرمز M',
  status: 'ACTIVE',
  isActive: true,
  version: 4,
  barcode: '626000',
  weightGrams: 120,
  dimensions: { lengthCm: 10, widthCm: 5, heightCm: 3 },
  costPrice: { amount: '1500', currency: 'IRR' },
  salePrice: { amount: '2500', currency: 'IRR' },
  attributeValues: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const unverified: ProductVariant = {
  ...variant,
  logistics: { lengthMm: 100, widthMm: 50, heightMm: 30, shippingClass: null, measurementStatus: 'UNVERIFIED', measuredAt: null },
};
const verified: ProductVariant = {
  ...variant,
  logistics: { lengthMm: 101, widthMm: 51, heightMm: 31, shippingClass: 'LONG', measurementStatus: 'VERIFIED', measuredAt: '2026-12-22T18:00:00Z' },
};
const verificationLabel = /تمام اندازه‌ها را با اندازه‌گیری واقعی کالا/;

function renderDialog(props: Partial<Parameters<typeof VariantEditDialog>[0]> = {}) {
  return render(
    <FeedbackProvider>
      <VariantEditDialog variant={variant} onSaved={vi.fn()} onClose={vi.fn()} {...props} />
    </FeedbackProvider>,
  );
}

describe('VariantEditDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateVariant.mockResolvedValue({ variant });
  });

  it('prefills fields and strips non-digit characters from numeric inputs', () => {
    renderDialog();
    expect(screen.getByLabelText('بارکد')).toHaveValue('626000');
    expect(screen.getByLabelText('وزن (گرم)')).toHaveValue('120');
    expect(screen.getByLabelText('طول (سانتیمتر)')).toHaveValue('10');

    fireEvent.change(screen.getByLabelText('وزن (گرم)'), { target: { value: '1a2b3' } });
    expect(screen.getByLabelText('وزن (گرم)')).toHaveValue('123');
  });

  it('shows a validation error for numbers longer than ten digits', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('وزن (گرم)'), { target: { value: '12345678901' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    expect(screen.getByText('فقط عدد صحیح مثبت مجاز است.')).toBeInTheDocument();
    expect(mocks.updateVariant).not.toHaveBeenCalled();
  });

  it('closes without calling the API when nothing changed', () => {
    const onClose = vi.fn();
    renderDialog({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.updateVariant).not.toHaveBeenCalled();
  });

  it('sends changed fields with the expectedVersion and reports success', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderDialog({ onSaved, onClose });
    fireEvent.change(screen.getByLabelText('بارکد'), { target: { value: '626001' } });
    fireEvent.change(screen.getByLabelText('وزن (گرم)'), { target: { value: '130' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));

    await waitFor(() =>
      expect(mocks.updateVariant).toHaveBeenCalledWith('v1', {
        barcode: '626001',
        weightGrams: 130,
        expectedVersion: 4,
      }),
    );
    expect(await screen.findByText(/ویرایش تنوع «LOCK-RED-M» ثبت شد/)).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not claim a save when an older variant without a version is rejected as stale', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    mocks.updateVariant.mockRejectedValue(new ApiClientError({
      code: 'STALE_VERSION', message: 'نسخهٔ تنوع تغییر کرده است.', requestId: 'stale-variant-test', statusCode: 409,
    }));
    renderDialog({ variant: { ...variant, version: undefined }, onSaved, onClose });
    fireEvent.change(screen.getByLabelText('بارکد'), { target: { value: '626001' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { barcode: '626001', expectedVersion: 0 }));
    expect(await screen.findByText('نسخهٔ تنوع تغییر کرده است.')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends null for cleared optional fields', async () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('بارکد'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() =>
      expect(mocks.updateVariant).toHaveBeenCalledWith(
        'v1',
        expect.objectContaining({ barcode: null }),
      ),
    );
  });

  it.each([unverified, verified])('preserves logistics when unrelated fields change ($logistics.measurementStatus)', async measured => {
    renderDialog({ variant: measured });
    fireEvent.change(screen.getByLabelText('بارکد'), { target: { value: '626008' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { barcode: '626008', expectedVersion: 4 }));
  });

  it('does not silently treat converted legacy data as measured dimensions', async () => {
    renderDialog({ variant: unverified });
    expect(screen.getByText('اطلاعات لجستیکی تأیید نشده است')).toBeInTheDocument();
    expect(screen.getByLabelText('طول (میلی‌متر)')).toHaveValue('');
    expect(screen.getByLabelText('وزن خالص (گرم)')).toHaveValue('');
    expect(screen.getByText('مقدار قبلی (تأیید نشده): 100')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: verificationLabel })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    expect(mocks.updateVariant).not.toHaveBeenCalled();
  });

  it('saves only explicitly changed measured fields and invalidates verification', async () => {
    renderDialog({ variant: verified });
    expect(screen.getByText('اندازه‌گیری تأییدشده')).toBeInTheDocument();
    expect(screen.getByText(/آخرین اندازه‌گیری:/)).toBeInTheDocument();
    expect(screen.getByLabelText('طول (میلی‌متر)')).toHaveValue('101');
    fireEvent.change(screen.getByLabelText('طول (میلی‌متر)'), { target: { value: '۱۰۷' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { lengthMm: 107, verifyLogistics: false, expectedVersion: 4 }));
  });

  it('requires explicit complete verification and submits canonical mm, grams and class only', async () => {
    renderDialog({ variant: unverified });
    fireEvent.change(screen.getByLabelText('وزن خالص (گرم)'), { target: { value: '١٢١' } });
    fireEvent.change(screen.getByLabelText('طول (میلی‌متر)'), { target: { value: '۱۰۱' } });
    fireEvent.change(screen.getByLabelText('عرض (میلی‌متر)'), { target: { value: '51' } });
    fireEvent.change(screen.getByLabelText('ارتفاع (میلی‌متر)'), { target: { value: '31' } });
    fireEvent.change(screen.getByLabelText('کلاس حمل'), { target: { value: 'LONG' } });
    const confirm = screen.getByRole('checkbox', { name: verificationLabel });
    expect(confirm).toBeEnabled();
    expect(confirm).not.toBeChecked();
    fireEvent.click(confirm);
    expect(confirm).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { weightGrams: 121, lengthMm: 101, widthMm: 51, heightMm: 31, shippingClass: 'LONG', verifyLogistics: true, expectedVersion: 4 }));
  });

  it('requires confirming again after editing a verified draft', async () => {
    renderDialog({ variant: verified });
    const confirm = screen.getByRole('checkbox', { name: verificationLabel });
    fireEvent.click(confirm);
    fireEvent.change(screen.getByLabelText('طول (میلی‌متر)'), { target: { value: '102' } });
    expect(confirm).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { lengthMm: 102, verifyLogistics: false, expectedVersion: 4 }));
  });

  it('clears only a deliberately selected prior measurement', async () => {
    renderDialog({ variant: unverified });
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن مقدار قبلی طول (میلی‌متر)' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(mocks.updateVariant).toHaveBeenCalledWith('v1', { lengthMm: null, verifyLogistics: false, expectedVersion: 4 }));
  });

  it.each(['0', '-1', '1.2', '2147483648'])('rejects invalid measured dimensions (%s) instead of coercing them', value => {
    renderDialog({ variant: unverified });
    fireEvent.change(screen.getByLabelText('طول (میلی‌متر)'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    expect(screen.getByText(/عدد صحیح مثبت تا/)).toBeInTheDocument();
    expect(mocks.updateVariant).not.toHaveBeenCalled();
  });

  it('surfaces a generic error on failure', async () => {
    mocks.updateVariant.mockRejectedValue(new Error('down'));
    renderDialog();
    fireEvent.change(screen.getByLabelText('بارکد'), { target: { value: '626001' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    expect(
      await screen.findByText('ویرایش تنوع ناموفق بود؛ دوباره تلاش کنید.'),
    ).toBeInTheDocument();
  });
});