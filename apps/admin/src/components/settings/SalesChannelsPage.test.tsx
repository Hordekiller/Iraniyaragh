import { fireEvent, render, screen, within } from '@testing-library/react';
import type { SalesChannelSettingView } from '@iranyaragh/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { listProducts } from '@/lib/catalog/catalog-api';
import { SalesChannelsPage } from './SalesChannelsPage';

const auth = vi.hoisted(() => ({ user: { userId: 'staff-test', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api/client', async load => ({ ...await load<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
vi.mock('@/lib/catalog/catalog-api', () => ({ listProducts: vi.fn() }));
const call = vi.mocked(apiFetch);
const torob: SalesChannelSettingView = {
  channel: 'TOROB', version: 0, onboarding: 'NOT_REGISTERED', merchantReference: null, trackingEnabled: false, sampleProductIds: [], samples: [],
};
const emalls: SalesChannelSettingView = { ...torob, channel: 'EMALLS' };
const response = { data: [torob, emalls] };
const sample = { id: 'public-product', slug: 'public-hinge', name: 'لولای نمونهٔ آزمون' };
const card = (name: string) => within(screen.getByRole('region', { name }));

describe('sales channel setup', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    call.mockReset().mockResolvedValue(response);
    vi.mocked(listProducts).mockReset();
  });

  it('starts both channels unregistered and links to their official onboarding pages', async () => {
    render(<SalesChannelsPage />);
    expect(await screen.findByRole('link', { name: 'ثبت فروشگاه در ترب' })).toHaveAttribute('href', 'https://panel.torob.com/');
    expect(await screen.findByRole('link', { name: 'ثبت فروشگاه در ایمالز' })).toHaveAttribute('href', 'https://emalls.ir/ShopRequest/');
    expect(card('ترب').getByRole('switch', { name: /اندازه‌گیری/ })).not.toBeChecked();
    expect(card('ایمالز').getByRole('textbox', { name: 'شناسهٔ عمومی فروشگاه' })).toHaveValue('');
  });

  it('saves explicit settings and published catalog samples for the selected channel', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [sample], meta: { total: 1 } } as never);
    call.mockResolvedValueOnce(response).mockResolvedValueOnce({ data: {
      ...torob, version: 1, onboarding: 'SUBMITTED', merchantReference: 'public-id', trackingEnabled: true,
      sampleProductIds: [sample.id], samples: [sample],
    } });
    render(<SalesChannelsPage />);
    await screen.findByRole('region', { name: 'ترب' });
    const pane = card('ترب');
    fireEvent.mouseDown(pane.getByRole('combobox', { name: 'وضعیت ثبت‌نام در سرویس' }));
    fireEvent.click(await screen.findByRole('option', { name: 'درخواست ارسال شده' }));
    fireEvent.change(pane.getByRole('textbox', { name: 'شناسهٔ عمومی فروشگاه' }), { target: { value: 'public-id' } });
    fireEvent.click(pane.getByRole('switch', { name: /اندازه‌گیری/ }));
    const search = pane.getByRole('combobox', { name: 'افزودن نمونه از کاتالوگ' });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: 'لولای نمونه' } });
    fireEvent.click(await screen.findByRole('option', { name: sample.name }));
    fireEvent.click(pane.getByRole('button', { name: 'ذخیره تنظیمات ترب' }));
    await pane.findByText('تنظیمات کانال ذخیره شد.');
    expect(pane.getByRole('link', { name: sample.name })).toHaveAttribute('href', '/products/public-hinge');
    expect(call.mock.calls[1]?.[0]).toBe('/settings/admin/sales-channels/TOROB');
    expect(call.mock.calls[1]?.[1]?.body).toEqual({ expectedVersion: 0, onboarding: 'SUBMITTED',
      merchantReference: 'public-id', trackingEnabled: true, sampleProductIds: [sample.id] });
  });

  it('replays the same command after an uncertain result and recovers a stale settings version', async () => {
    call.mockResolvedValueOnce(response).mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new ApiClientError({ code: 'STALE_VERSION', statusCode: 409, requestId: 'marketplace', message: 'stale' }))
      .mockResolvedValueOnce({ data: [torob, { ...emalls, version: 2, merchantReference: 'server-id' }] });
    render(<SalesChannelsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ذخیره تنظیمات ایمالز' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }));
    fireEvent.click(await screen.findByRole('button', { name: 'دریافت دوبارهٔ تنظیمات' }));
    expect(await screen.findByDisplayValue('server-id')).toBeEnabled();
    expect(call.mock.calls[1]?.[1]?.headers).toEqual(call.mock.calls[2]?.[1]?.headers);
    expect(call.mock.calls[1]?.[1]?.body).toEqual(call.mock.calls[2]?.[1]?.body);
  });
});
