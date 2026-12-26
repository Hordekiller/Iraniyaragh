import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { ApiClientError } from '@/lib/api/client';
import type { ProductVariant } from '@iranyaragh/contracts';
import { updateVariant } from '@/lib/catalog/catalog-api';
import { VariantPackingDialog } from '../VariantPackingDialog';
vi.mock('@/lib/catalog/catalog-api', () => ({ updateVariant: vi.fn() }));
const variant: ProductVariant = { id: 'v1', sku: 'SKU-1', isActive: true, version: 5, inventoryUnit: 'PIECE', salePrice: { amount: '1000', currency: 'IRR' }, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', weightGrams: 250,
  logistics: { lengthMm: 250, widthMm: 80, heightMm: 40, shippingClass: 'LONG', measurementStatus: 'VERIFIED', measuredAt: '2026-01-01T00:00:00Z' }, packing: { factoryPack: null, carton: null, handling: null, measurementStatus: 'UNVERIFIED', measuredAt: null } };
const verified: ProductVariant = { ...variant, packing: { factoryPack: { units: 2, measurement: { grossGrams: 600, lengthMm: 255, widthMm: 165, heightMm: 45 } }, carton: { units: 4, measurement: null, containsFactoryPacks: true }, handling: { orientation: 'FIXED', stacking: 'SINGLE_LAYER_ONLY', mixing: 'DEDICATED', compatibilityGroup: null }, measurementStatus: 'VERIFIED', measuredAt: '2026-01-02T00:00:00Z' } };
function renderDialog(row = variant, onSaved = vi.fn(), onClose = vi.fn()) { render(<FeedbackProvider><VariantPackingDialog variant={row} onSaved={onSaved} onClose={onClose} /></FeedbackProvider>); return { onSaved, onClose }; }
function change(label: string, value: string) { fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } }); }
function toggle(label: string) { fireEvent.click(screen.getByRole('checkbox', { name: label })); }
const confirm = 'اطلاعات واقعی بسته‌بندی و چیدمان را تأیید می‌کنم';
const save = 'ذخیره اطلاعات بسته‌بندی';
function handling() { toggle('شرایط چیدمان و ترکیب کالا مشخص است'); change('جهت مجاز کالا', 'FIXED'); change('چیدمان و لایه‌بندی', 'SINGLE_LAYER_ONLY'); change('روش ترکیب یا بسته‌بندی اختصاصی', 'DEDICATED'); }

describe('SKU packing dialog', () => {
  beforeEach(() => { vi.mocked(updateVariant).mockReset().mockResolvedValue({ variant }); });
  it.each([undefined, 'MM'])('fails closed without an authoritative piece unit (%s)', inventoryUnit => {
    renderDialog({ ...verified, inventoryUnit });
    expect(screen.getByText(/ویرایش نیازمند واحد عددی/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: confirm })).toBeDisabled();
    expect(screen.getByRole('button', { name: save })).toBeDisabled();
    expect(screen.getByText(/آخرین تأیید:/)).toBeInTheDocument();
    expect(updateVariant).not.toHaveBeenCalled();
  });
  it('preserves verified values and closes unchanged without a PATCH', () => {
    const { onClose } = renderDialog(verified);
    expect(screen.getByLabelText(/تعداد کالا در بسته کارخانه/)).toHaveValue('2');
    expect(screen.getByLabelText(/کارتن شامل بسته‌های کامل/)).toHaveValue('yes');
    expect(screen.getByRole('checkbox', { name: confirm })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: save })); expect(onClose).toHaveBeenCalled(); expect(updateVariant).not.toHaveBeenCalled();
  });
  it('preserves unknown group and measurement states in an explicit draft', async () => {
    renderDialog(); toggle('تعداد بسته کارخانه مشخص است'); change('تعداد کالا در بسته کارخانه', '۲');
    fireEvent.click(screen.getByRole('button', { name: save }));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledWith('v1', { expectedVersion: 5, packing: { factoryPack: { units: 2, measurement: null }, carton: null, handling: null, verify: false } }));
  });
  it('verifies complete explicit handling only with verified unit measurements', async () => {
    const { onSaved, onClose } = renderDialog(); handling();
    expect(screen.getByRole('checkbox', { name: confirm })).toBeEnabled(); toggle(confirm);
    fireEvent.click(screen.getByRole('button', { name: save }));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledWith('v1', { expectedVersion: 5, packing: { factoryPack: null, carton: null, handling: { orientation: 'FIXED', stacking: 'SINGLE_LAYER_ONLY', mixing: 'DEDICATED', compatibilityGroup: null }, verify: true } }));
    expect(onSaved).toHaveBeenCalled(); expect(onClose).toHaveBeenCalled();
  });
  it('disables verification for unverified net measurements but allows a draft', async () => {
    renderDialog({ ...variant, logistics: { ...variant.logistics!, measurementStatus: 'UNVERIFIED', measuredAt: null } }); handling();
    expect(screen.getByRole('checkbox', { name: confirm })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: save })); await waitFor(() => expect(updateVariant).toHaveBeenCalledWith('v1', expect.objectContaining({ packing: expect.objectContaining({ verify: false }) })));
  });
  it('requires complete outer measurements, and keeps carton relationship explicitly unknown', async () => {
    renderDialog(); toggle('تعداد کارتن کارخانه مشخص است'); change('تعداد کالا در کارتن کارخانه', '4'); toggle('ابعاد خارجی و وزن ناخالص کارتن کارخانه اندازه‌گیری شده است');
    change('کارتن کارخانه: وزن ناخالص', '1000'); fireEvent.click(screen.getByRole('button', { name: save })); expect(await screen.findByText(/وزن ناخالص و هر سه بُعد خارجی/)).toBeInTheDocument();
    change('کارتن کارخانه: طول خارجی', '260'); change('کارتن کارخانه: عرض خارجی', '90'); change('کارتن کارخانه: ارتفاع خارجی', '90');
    fireEvent.click(screen.getByRole('button', { name: save })); await waitFor(() => expect(updateVariant).toHaveBeenCalledWith('v1', { expectedVersion: 5, packing: { factoryPack: null, carton: { units: 4, measurement: { grossGrams: 1000, lengthMm: 260, widthMm: 90, heightMm: 90 }, containsFactoryPacks: null }, handling: null, verify: false } }));
  });
  it('revokes explicit attestation on edit and clears only a deliberately disabled group', async () => {
    renderDialog(verified); toggle(confirm); expect(screen.getByRole('checkbox', { name: confirm })).toBeChecked();
    change('کارتن شامل بسته‌های کامل', 'no'); expect(screen.getByRole('checkbox', { name: confirm })).not.toBeChecked();
    toggle('تعداد بسته کارخانه مشخص است'); fireEvent.click(screen.getByRole('button', { name: save }));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledWith('v1', { expectedVersion: 5, packing: { factoryPack: null, carton: { units: 4, measurement: null, containsFactoryPacks: false }, handling: verified.packing?.handling, verify: false } }));
  });
  it('fails stale-version edits and requires reloading current data', async () => {
    vi.mocked(updateVariant).mockRejectedValue(new ApiClientError({ code: 'STALE_VERSION', message: '', requestId: 'stale', statusCode: 409 }));
    const { onSaved, onClose } = renderDialog(); handling(); fireEvent.click(screen.getByRole('button', { name: save }));
    await screen.findByText(/نسخهٔ کالا تغییر کرده است/); expect(screen.getByRole('button', { name: save })).toBeDisabled(); expect(onSaved).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
  it('does not claim success after a network error', async () => {
    vi.mocked(updateVariant).mockRejectedValue(new Error('offline'));
    const { onSaved } = renderDialog(); handling(); fireEvent.click(screen.getByRole('button', { name: save })); await screen.findByText(/ثبت بسته‌بندی تأیید نشد/); expect(onSaved).not.toHaveBeenCalled();
  });
});
