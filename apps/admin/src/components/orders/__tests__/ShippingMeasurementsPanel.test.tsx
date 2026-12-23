import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminOrderDetail } from '@/lib/orders/orders-types';
import type { FulfillmentPickListResponse } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { ShippingMeasurementsPanel, measurementEligible } from '../ShippingMeasurementsPanel';
import { emptyMeasurement, measurementInput } from '../measurement-input';

const api = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), record: vi.fn() }));
vi.mock('@/lib/shipments/shipping-measurements-api', () => ({ shippingMeasurementsApi: api }));

const order = {
  id: 'order-1', status: 'PAID', payments: [{ status: 'PAID' }],
  items: [{}], fulfillment: { status: 'READY_TO_SHIP' }, shipment: null, truncation: { items: false },
} as unknown as AdminOrderDetail;
const picks = { fulfillment: { id: 'f1', status: 'READY_TO_SHIP' }, items: [{ quantity: 2, pick: { quantity: 2 } }] } as FulfillmentPickListResponse['data'];
const row = { id: 'm1', revision: 1, goodsWeightGrams: 250, packagingWeightGrams: 20, grossWeightGrams: 270,
  outerLengthMm: 200, outerWidthMm: 100, outerHeightMm: 30, measuredAt: '2025-01-01T10:00:00.000Z',
  createdAt: '2025-01-01T11:00:00.000Z', carrierCostRial: null, packagingCostRial: '0' };
const valid = { ...emptyMeasurement(), goodsWeightGrams: '250', packagingWeightGrams: '20', grossWeightGrams: '270',
  outerLengthMm: '200', outerWidthMm: '100', outerHeightMm: '30', measuredAt: '2025-01-01T10:00',
  weighingReference: 'weight-ref', reason: 'weighed' };
const identity = { expectedRevision: null, fulfillmentId: 'f1', shipmentId: null };
function fill() {
  const values = { 'وزن کالا (گرم)': '250', 'وزن بسته‌بندی (گرم)': '20', 'وزن کل (گرم)': '270',
    'طول بیرونی (میلی‌متر)': '200', 'عرض بیرونی (میلی‌متر)': '100', 'ارتفاع بیرونی (میلی‌متر)': '30',
    'زمان وزن‌کشی': '2025-01-01T10:00', 'مرجع وزن‌کشی': 'weight-ref', 'علت ثبت یا اصلاح': 'weighed' };
  for (const [label, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
describe('Shipping measurements', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.list.mockResolvedValue({ items: [row], nextBeforeRevision: null });
    api.record.mockResolvedValue({ ...row, revision: 2 });
    api.detail.mockResolvedValue({ ...row, carrier: null, weighingReference: 'private-ref', carrierCostReference: null,
      packagingCostReference: 'private-zero', packagingCostRecordedAt: '2025-01-01T11:00:00.000Z', reason: 'private-reason', actorId: 'actor' });
  });
  it('displays immutable summary and unknown versus documented zero, without private evidence for read-only permission', async () => {
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage={false} />);
    expect(await screen.findByText('نسخه 1 · ثبت اپراتور، بدون تأیید خارجی')).toBeInTheDocument();
    expect(screen.getByText('هزینه حامل: نامشخص · هزینه بسته‌بندی: ۰ ریال')).toBeInTheDocument();
    expect(screen.queryByText('جزئیات خصوصی نسخه 1')).not.toBeInTheDocument();
    expect(screen.queryByText('ثبت نسخه وزن‌کشی')).not.toBeInTheDocument();
    expect(api.detail).not.toHaveBeenCalled();
  });
  it('loads private detail only explicitly, and closes it', async () => {
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'جزئیات خصوصی نسخه 1' }));
    expect(await screen.findByText('مرجع وزن‌کشی: private-ref')).toBeInTheDocument();
    expect(api.detail).toHaveBeenCalledWith('order-1', 1, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'بستن جزئیات' }));
    expect(screen.queryByText('مرجع وزن‌کشی: private-ref')).not.toBeInTheDocument();
  });
  it('rejects invalid input and retries an ambiguous write with exact original key and input', async () => {
    api.record.mockRejectedValueOnce(new Error('network'));
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت نسخه وزن‌کشی' }));
    expect(screen.getByText('وزن، ابعاد، زمان و مستندات هزینه را با مقادیر معتبر و کامل وارد کنید.')).toBeInTheDocument();
    expect(api.record).not.toHaveBeenCalled();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نسخه وزن‌کشی' }));
    expect(await screen.findByText('network')).toBeInTheDocument();
    expect(screen.getByLabelText('وزن کالا (گرم)')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'تلاش مجدد همان ثبت' }));
    expect(await screen.findByText('نسخه 2 ثبت شد؛ تأیید خارجی نشده است.')).toBeInTheDocument();
    expect(api.record.mock.calls[1]).toEqual(api.record.mock.calls[0]);
    expect(api.record.mock.calls[0][1]).toMatchObject({ expectedRevision: 1, fulfillmentId: 'f1', shipmentId: null, carrierCost: null, packagingCost: null });
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });
  it('refreshes current revision on conflict, but does not resubmit automatically', async () => {
    api.record.mockRejectedValueOnce(new ApiClientError({ code: 'SHIPPING_EVIDENCE_CONFLICT', message: 'conflict', requestId: 'r', statusCode: 409 }));
    api.list.mockResolvedValueOnce({ items: [row], nextBeforeRevision: null }).mockResolvedValueOnce({ items: [{ ...row, revision: 3 }], nextBeforeRevision: null });
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage />);
    await screen.findByRole('button', { name: 'ثبت نسخه وزن‌کشی' });
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نسخه وزن‌کشی' }));
    expect(await screen.findByText('آخرین نسخه: 3')).toBeInTheDocument();
    expect(api.record).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('وزن کالا (گرم)')).toBeEnabled();
  });
  it('records documented zero and exact nonzero expenses, navigates history, and refreshes the head', async () => {
    api.list.mockResolvedValueOnce({ items: [{ ...row, id: 'm2', revision: 2 }], nextBeforeRevision: 2 })
      .mockResolvedValueOnce({ items: [row], nextBeforeRevision: null })
      .mockResolvedValueOnce({ items: [{ ...row, id: 'm2', revision: 2 }], nextBeforeRevision: null });
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'نسخه‌های قدیمی‌تر' }));
    expect(await screen.findByText('نسخه 1 · ثبت اپراتور، بدون تأیید خارجی')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'به‌روزرسانی تاریخچه' }));
    await waitFor(() => expect(screen.queryByText('نسخه 1 · ثبت اپراتور، بدون تأیید خارجی')).not.toBeInTheDocument());
    fill();
    fireEvent.change(screen.getByLabelText('حامل (در صورت مشخص بودن)'), { target: { value: 'post' } });
    for (const [title, amount] of [['حامل', '5000'], ['بسته‌بندی', '0']]) {
      fireEvent.click(screen.getByLabelText(`مبلغ مستند ${title} مشخص است`));
      fireEvent.change(screen.getByLabelText(`مبلغ ${title} (ریال)`), { target: { value: amount } });
      fireEvent.change(screen.getByLabelText(`مرجع ${title}`), { target: { value: 'receipt' } });
      fireEvent.change(screen.getByLabelText(`زمان ثبت ${title}`), { target: { value: '2025-01-01T11:00' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نسخه وزن‌کشی' }));
    await screen.findByText('نسخه 2 ثبت شد؛ تأیید خارجی نشده است.');
    expect(api.record.mock.calls[0][1]).toMatchObject({ carrier: 'post', carrierCost: { amountRial: '5000' }, packagingCost: { amountRial: '0' } });
  });
  it('fails closed until history is loaded, then allows a manual refresh', async () => {
    api.list.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [], nextBeforeRevision: null });
    render(<ShippingMeasurementsPanel order={order} picks={picks} canManage />);
    expect(await screen.findByText('دریافت تاریخچه وزن‌کشی ناموفق بود.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ثبت نسخه وزن‌کشی' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'به‌روزرسانی تاریخچه' }));
    expect(await screen.findByText('آخرین نسخه: بدون ثبت')).toBeInTheDocument();
    await screen.findByRole('button', { name: 'ثبت نسخه وزن‌کشی' });
  });
  it('requires paid pick-complete prepared orders and exact shipment state', () => {
    expect(measurementEligible(order, picks)).toBe(true);
    expect(measurementEligible({ ...order, status: 'CREDIT_APPROVED' }, picks)).toBe(false);
    expect(measurementEligible(order, null)).toBe(false);
    expect(measurementEligible(order, { ...picks, items: [{ ...picks.items[0], pick: null }] })).toBe(false);
    expect(measurementEligible({ ...order, truncation: { ...order.truncation, items: true } }, picks)).toBe(false);
    expect(measurementEligible({ ...order, shipment: { id: 's1', carrier: 'carrier', status: 'SHIPPED', trackingCode: 'track', dispatchedAt: '' } }, picks)).toBe(false);
  });
  it('validates exact integers, chronology, cost evidence and bounds with no conversion or inferred data', () => {
    expect(measurementInput(valid, identity, null)).toMatchObject({ goodsWeightGrams: 250, grossWeightGrams: 270, carrierCost: null, packagingCost: null });
    const expense = { known: true, amount: '0', reference: 'zero-ref', at: '2025-01-01T11:00' };
    expect(measurementInput({ ...valid, packagingCost: expense }, identity, null).packagingCost?.amountRial).toBe('0');
    expect(measurementInput({ ...valid, carrierCost: expense }, identity, 'carrier').carrier).toBe('carrier');
    for (const invalid of [{ ...valid, grossWeightGrams: '271' }, { ...valid, outerLengthMm: '0' },
      { ...valid, goodsWeightGrams: '1.5' }, { ...valid, measuredAt: '' }, { ...valid, reason: ' ' },
      { ...valid, carrierCost: expense }, { ...valid, packagingCost: { ...expense, amount: '9223372036854775808' } },
      { ...valid, packagingCost: { ...expense, at: '2025-01-01T09:00' } }]) expect(() => measurementInput(invalid, identity, null)).toThrow();
  });
});
