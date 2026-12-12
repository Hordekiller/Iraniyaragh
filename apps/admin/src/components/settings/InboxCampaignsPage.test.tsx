import { fireEvent, render, screen } from '@testing-library/react';
import type { InboxCampaignView } from '@iranyaragh/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { InboxCampaignsPage } from './InboxCampaignsPage';

const auth = vi.hoisted(() => ({ user: { userId: 'admin-test', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api/client', async load => ({ ...await load<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
const call = vi.mocked(apiFetch);
const campaign: InboxCampaignView = {
  id: 'fixture-campaign', title: 'کمپین آزمون', body: 'متن آزمون', startsAt: '2099-05-14T03:30:00.000Z',
  endsAt: '2099-05-15T03:30:00.000Z', version: 1, cancelledAt: null, completedAt: null, delivered: 0,
};

describe('scheduled inbox campaigns', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    auth.isRestoring = false;
    call.mockReset().mockResolvedValue({ data: [] });
  });

  it('requires text and a period and replays an ambiguous schedule with the same request', async () => {
    call.mockResolvedValueOnce({ data: [] }).mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce({ data: campaign });
    render(<InboxCampaignsPage />);
    await screen.findByText('کمپینی زمان‌بندی نشده است.');
    const submit = screen.getByRole('button', { name: 'زمان‌بندی کمپین' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/عنوان/), { target: { value: campaign.title } });
    fireEvent.change(screen.getByLabelText(/متن اعلان/), { target: { value: campaign.body } });
    fireEvent.change(screen.getByLabelText(/شروع به وقت دستگاه/), { target: { value: '2099-05-14T03:30' } });
    fireEvent.change(screen.getByLabelText(/پایان به وقت دستگاه/), { target: { value: '2099-05-15T03:30' } });
    fireEvent.click(submit);
    fireEvent.click(await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }));
    await screen.findByText('زمان‌بندی کمپین در سرور ثبت شد.');
    expect(call.mock.calls[2]?.[1]?.headers).toEqual(call.mock.calls[1]?.[1]?.headers);
    expect(call.mock.calls[2]?.[1]?.body).toEqual(call.mock.calls[1]?.[1]?.body);
  });

  it('asks for confirmation before cancelling a versioned campaign', async () => {
    call.mockResolvedValueOnce({ data: [campaign] }).mockResolvedValueOnce({ data: { ...campaign, version: 2, cancelledAt: '2026-12-12T10:00:00Z' } });
    render(<InboxCampaignsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'لغو ارسال‌های بعدی' }));
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'تأیید لغو' }));
    await screen.findByText('لغو کمپین در سرور ثبت شد.');
    expect(call.mock.calls[1]?.[0]).toBe('/notifications/campaigns/admin/fixture-campaign/cancel');
    expect(call.mock.calls[1]?.[1]?.body).toEqual({ expectedVersion: 1 });
  });

  it('never loads the campaign list for staff without settings access', () => {
    auth.user.permissions = [];
    render(<InboxCampaignsPage />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(call).not.toHaveBeenCalled();
  });
});
