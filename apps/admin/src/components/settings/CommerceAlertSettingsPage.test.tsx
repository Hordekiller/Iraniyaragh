import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { CommerceAlertSettingsPage } from './CommerceAlertSettingsPage';

const auth = vi.hoisted(() => ({ user: { permissions: ['settings.manage'] } }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api/client', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
const call = vi.mocked(apiFetch);
const initial = { version: 0, stockEnabled: false, priceEnabled: false, cartDelayMinutes: null };
const response = (settings = initial) => ({ data: { settings } });
const save = () => screen.getByRole('button', { name: 'ذخیرهٔ قواعد اعلان' });
const delayInput = () => screen.getByRole('spinbutton', { name: /زمان انتظار/ });

describe('commerce alert settings', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    call.mockReset().mockResolvedValue(response());
  });

  it('requires permission and does not fetch settings for unauthorized staff', () => {
    auth.user.permissions = [];
    render(<CommerceAlertSettingsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است');
    expect(call).not.toHaveBeenCalled();
  });

  it('leaves blank reminders disabled and retries an ambiguous save with the same command', async () => {
    call.mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('request interrupted'))
      .mockResolvedValueOnce(response({ ...initial, version: 1, stockEnabled: true, priceEnabled: true }));
    render(<CommerceAlertSettingsPage />);
    await screen.findByRole('spinbutton');
    expect(delayInput()).toHaveValue(null);
    fireEvent.change(delayInput(), { target: { value: '14' } });
    expect(save()).toBeDisabled();
    fireEvent.change(delayInput(), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('اعلان موجود شدن کالا'));
    fireEvent.click(screen.getByLabelText('اعلان کاهش قیمت کالا'));
    fireEvent.click(save());
    const retry = await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' });
    expect(delayInput()).toBeDisabled();
    fireEvent.click(retry);
    await screen.findByText('تنظیمات اعلان ذخیره شد.');
    expect(call.mock.calls[1]).toEqual(call.mock.calls[2]);
    expect(call.mock.calls[2]?.[1]?.body).toEqual({
      expectedVersion: 0, stockEnabled: true, priceEnabled: true, cartDelayMinutes: null,
    });
  });

  it('reloads a stale settings version before enabling another save', async () => {
    call.mockResolvedValueOnce(response())
      .mockRejectedValueOnce(new ApiClientError({ code: 'STALE_VERSION', statusCode: 409, requestId: 'test-alert', message: 'stale' }))
      .mockResolvedValueOnce({ data: { settings: { ...initial, version: 2, cartDelayMinutes: 45 } } });
    render(<CommerceAlertSettingsPage />);
    await screen.findByRole('spinbutton');
    fireEvent.click(save());
    const reload = await screen.findByRole('button', { name: 'دریافت دوبارهٔ تنظیمات' });
    expect(save()).toBeDisabled();
    fireEvent.click(reload);
    expect(await screen.findByDisplayValue('45')).toBeEnabled();
    expect(save()).toBeEnabled();
  });
});
