import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { PromotionSimulationResponse } from '@iranyaragh/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromotionSimulator } from './PromotionSimulator';
import { listPromotionShippingMethods, simulatePromotion } from '@/lib/promotions/promotions-api';
import { readDeliveryGeography } from '@/lib/settings/delivery-geography-api';

vi.mock('@/lib/promotions/promotions-api', () => ({
  listPromotionShippingMethods: vi.fn(),
  simulatePromotion: vi.fn(),
}));
vi.mock('@/lib/settings/delivery-geography-api', () => ({
  readDeliveryGeography: vi.fn(),
}));

const money = (amount: string) => ({ amount, currency: 'IRR' as const });
const estimate: PromotionSimulationResponse['data'] = {
  lines: [{ sku: 'SKU-1', quantity: 2, available: 1, unitPrice: money('20000'), subtotal: money('40000'),
    discount: money('2000'), netUnitPrice: money('19000'), payable: money('38000') }],
  subtotal: money('40000'), itemDiscount: money('2000'), shipping: money('5000'), shippingDiscount: money('5000'),
  tradeItemDiscount: money('2000'), payable: money('38000'), couponError: null,
  applied: [{ promotionId: 'one', name: 'قیمت همکار', kind: 'FIXED_ITEM', discount: money('2000'), shippingDiscount: money('0'), tradeOnly: true }],
  rejected: [{ promotionId: 'two', name: 'ارسال شهر دیگر', reason: 'DESTINATION' }],
};

describe('promotion simulator', () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);
  it('submits the selected method and an explicit trade scenario and renders server totals and warnings', async () => {
    vi.mocked(listPromotionShippingMethods).mockResolvedValue([{ code: 'post', title: 'پست', isActive: true }]);
    vi.mocked(readDeliveryGeography).mockResolvedValue({ version: 2, provinces: [] });
    vi.mocked(simulatePromotion).mockResolvedValueOnce(estimate);
    render(<PromotionSimulator />);
    fireEvent.change(screen.getByRole('textbox', { name: 'اقلام سناریو (SKU و تعداد)' }), { target: { value: 'SKU-1 ۲' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'نوع مشتری' }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'همکار تأییدشده آزمایشی' }));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'روش حمل' }));
    fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'پست' }));
    fireEvent.click(screen.getByRole('button', { name: 'محاسبه سناریو' }));
    expect(await screen.findByText('مبلغ نهایی')).toBeVisible();
    expect(simulatePromotion).toHaveBeenCalledWith({
      lines: [{ sku: 'SKU-1', quantity: 2 }], customer: { trade: true, firstPurchase: true }, shippingMethodCode: 'post',
    });
    expect(screen.getByText('سهم همکاری از تخفیف اقلام')).toBeVisible();
    expect(screen.getByText(/موجودی بعضی اقلام/u)).toBeVisible();
    expect(screen.getByText(/مقصد مشمول نیست/u)).toBeVisible();
  });

  it('validates input, reports configuration failures and lets an operator retry', async () => {
    vi.mocked(listPromotionShippingMethods).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    vi.mocked(readDeliveryGeography).mockResolvedValue({ version: 0, provinces: [] });
    vi.mocked(simulatePromotion).mockRejectedValueOnce(new Error('invalid'));
    render(<PromotionSimulator />);
    fireEvent.click(await screen.findByRole('button', { name: 'تلاش مجدد' }));
    fireEvent.click(screen.getByRole('button', { name: 'محاسبه سناریو' }));
    expect(screen.getByText(/کد SKU و تعداد را در هر خط/u)).toBeVisible();
    expect(simulatePromotion).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'اقلام سناریو (SKU و تعداد)' }), { target: { value: 'SKU-1 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'محاسبه سناریو' }));
    expect(await screen.findByText(/محاسبه انجام نشد/u)).toBeVisible();
  });
});
