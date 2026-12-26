import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { LoyaltySettingsPage } from './LoyaltySettingsPage';

const auth = vi.hoisted(() => ({ user: { userId: 'test', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api/client', async load => ({ ...await load<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
const call = vi.mocked(apiFetch);
const off = { version: 0, purchaseUnitIrr: null, referralBonus: null, referralFloorIrr: null };
const result = (policy = off) => ({ data: { policy } });
const input = (name: RegExp) => screen.getByRole('textbox', { name });
const save = () => screen.getByRole('button', { name: 'ثبت نسخهٔ قواعد' });

describe('loyalty policy form', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    auth.isRestoring = false;
    call.mockReset().mockResolvedValue(result());
  });

  it('has no rates filled in and requires both referral values', async () => {
    render(<LoyaltySettingsPage />);
    await screen.findByRole('textbox', { name: /مبلغ خرید به ریال/ });
    expect(input(/مبلغ خرید به ریال/)).toHaveValue('');
    fireEvent.change(input(/امتیاز معرفی دوست/), { target: { value: '۵' } });
    expect(save()).toBeDisabled();
    fireEvent.change(input(/حداقل مبلغ خرید دوست/), { target: { value: '۱۰۰۰۰' } });
    fireEvent.change(input(/مبلغ خرید به ریال/), { target: { value: '۵۰۰۰' } });
    fireEvent.click(save());
    await screen.findByText('نسخهٔ جدید قواعد باشگاه ثبت شد.');
    expect(call.mock.calls[1]?.[1]?.body).toEqual({ expectedVersion: 0, purchaseUnitIrr: '5000', referralBonus: 5, referralFloorIrr: '10000' });
  });

  it('replays the same payload and key when the outcome is uncertain and reloads a stale version', async () => {
    call.mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error('connection reset'))
      .mockRejectedValueOnce(new ApiClientError({ code: 'STALE_VERSION', statusCode: 409, requestId: 'loyalty', message: 'conflict' }))
      .mockResolvedValueOnce({ data: { policy: { ...off, version: 2, purchaseUnitIrr: '250' } } });
    render(<LoyaltySettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت نسخهٔ قواعد' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }));
    fireEvent.click(await screen.findByRole('button', { name: 'دریافت دوبارهٔ قواعد' }));
    expect(await screen.findByDisplayValue('250')).toBeEnabled();
    expect(call.mock.calls[1]?.[1]?.body).toEqual(call.mock.calls[2]?.[1]?.body);
    expect(call.mock.calls[1]?.[1]?.headers).toEqual(call.mock.calls[2]?.[1]?.headers);
  });

  it('does not fetch for an unauthorized or restoring staff session', () => {
    auth.isRestoring = true;
    const view = render(<LoyaltySettingsPage />);
    expect(screen.getByRole('status')).toBeVisible();
    auth.isRestoring = false;
    auth.user.permissions = [];
    view.rerender(<LoyaltySettingsPage />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(call).not.toHaveBeenCalled();
  });

  it('explains commissioning blockers without displaying unknown server diagnostics', async () => {
    call.mockResolvedValueOnce({ data: { policy: off, blockers: ['REFUND_POLICY_REQUIRED', 'constructor'] } });
    render(<LoyaltySettingsPage />);
    expect(await screen.findByText(/قاعده بازگرداندن امتیاز/)).toBeVisible();
    expect(screen.getByText(/شرایط سرور بررسی شود/)).toBeVisible();
    expect(screen.queryByText(/constructor/)).toBeNull();
  });
});
