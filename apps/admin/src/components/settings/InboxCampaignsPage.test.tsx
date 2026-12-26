import { fireEvent, render, screen } from '@testing-library/react';
import type { InboxCampaignView } from '@iranyaragh/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { InboxCampaignsPage } from './InboxCampaignsPage';

const auth = vi.hoisted(() => ({ user: { userId: 'admin-test', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api/client', async load => ({ ...await load<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
const call = vi.mocked(apiFetch);
const campaignApi = vi.fn();
const newsletterApi = vi.fn();
const unavailable = { consentVersion: 'v1', channels: { sms: { available: false, subscribed: 0, maxRecipients: null, maxCostPerSendIrr: null, dailyMaxSends: null, minIntervalHours: null }, email: { available: false, subscribed: 0 } } };
const available = { ...unavailable, channels: { ...unavailable.channels, sms: { available: true, subscribed: 60, maxRecipients: 100, maxCostPerSendIrr: 500, dailyMaxSends: 1000, minIntervalHours: 24 } } };
const campaign: InboxCampaignView = {
  id: 'fixture-campaign', title: 'کمپین آزمون', body: 'متن آزمون', startsAt: '2099-05-14T03:30:00.000Z',
  endsAt: '2099-05-15T03:30:00.000Z', version: 1, cancelledAt: null, completedAt: null, delivered: 0,
};

describe('scheduled inbox campaigns', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    auth.isRestoring = false;
    campaignApi.mockReset().mockResolvedValue({ data: [] });
    newsletterApi.mockReset().mockResolvedValue({ data: unavailable });
    call.mockReset().mockImplementation((route, options) =>
      route === '/notifications/newsletter/admin' ? newsletterApi(route, options) : campaignApi(route, options));
  });

  it('requires text and a period and replays an ambiguous schedule with the same request', async () => {
    campaignApi.mockResolvedValueOnce({ data: [] }).mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce({ data: campaign });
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
    expect(campaignApi.mock.calls[2]?.[1]?.headers).toEqual(campaignApi.mock.calls[1]?.[1]?.headers);
    expect(campaignApi.mock.calls[2]?.[1]?.body).toEqual(campaignApi.mock.calls[1]?.[1]?.body);
  });

  it('asks for confirmation before cancelling a versioned campaign', async () => {
    campaignApi.mockResolvedValueOnce({ data: [campaign] }).mockResolvedValueOnce({ data: { ...campaign, version: 2, cancelledAt: '2026-12-12T10:00:00Z' } });
    render(<InboxCampaignsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'لغو ارسال‌های بعدی' }));
    expect(campaignApi).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'تأیید لغو' }));
    await screen.findByText('لغو کمپین در سرور ثبت شد.');
    expect(campaignApi.mock.calls[1]?.[0]).toBe('/notifications/campaigns/admin/fixture-campaign/cancel');
    expect(campaignApi.mock.calls[1]?.[1]?.body).toEqual({ expectedVersion: 1 });
  });

  it('never loads the campaign list for staff without settings access', () => {
    auth.user.permissions = [];
    render(<InboxCampaignsPage />);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('SMS campaign confirmation and readiness', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    auth.isRestoring = false;
    campaignApi.mockReset().mockResolvedValue({ data: [] });
    newsletterApi.mockReset().mockResolvedValue({ data: available });
    call.mockReset().mockImplementation((route, options) =>
      route === '/notifications/newsletter/admin' ? newsletterApi(route, options) : campaignApi(route, options));
  });

  it('shows handset and exact provider cost evidence separately from dispatch and IRR budget', async () => {
    campaignApi.mockResolvedValueOnce({data:[{...campaign,channel:'SMS',submitted:4,reportEnabled:true,
       handsetDelivered:1,handsetNotDelivered:1,carrierPending:1,reportUnknown:1,
       providerCostCount:2,providerCostTotal:'10.12345678'}]});
    render(<InboxCampaignsPage />);
    expect(await screen.findByText(/رسیده به گوشی/)).toBeVisible();
    expect(screen.getByText(/واحد و تسویه نهایی تأیید نشده/)).toBeVisible();
    expect(screen.getByText(/10\.12345678/)).toBeVisible();
  });

  it('shows provider cost as unknown when not reported', async () => {
    campaignApi.mockResolvedValueOnce({data:[{...campaign,channel:'SMS',reportEnabled:false,providerCostTotal:null}]});
    render(<InboxCampaignsPage />);
    expect(await screen.findByText(/هزینه گزارش‌شده: نامشخص/)).toBeVisible();
  });

  it('keeps SMS unavailable without configured provider caps', async () => {
    newsletterApi.mockResolvedValueOnce({ data: unavailable });
    render(<InboxCampaignsPage />);
    await screen.findAllByText('در انتظار فعال‌سازی معتبر');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'کانال ارسال' }));
    expect(await screen.findByRole('option', { name: 'پیامک (SMS.ir)' })).toHaveAttribute('aria-disabled', 'true');
    expect(campaignApi).toHaveBeenCalledTimes(1);
  });

  it('requires numeric caps, explicit review, then schedules with the specified budget and audience', async () => {
    campaignApi.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({
      data: { ...campaign, channel: 'SMS', segment: 'ALL', maxRecipients: 20, budgetIrr: 10000, submitted: 1, failed: 0, unknown: 1 },
    });
    render(<InboxCampaignsPage />);
    await screen.findByText('آمادهٔ زمان‌بندی');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'کانال ارسال' }));
    fireEvent.click(await screen.findByRole('option', { name: 'پیامک (SMS.ir)' }));
    fireEvent.change(screen.getByLabelText(/عنوان/), { target: { value: campaign.title } });
    fireEvent.change(screen.getByLabelText(/متن اعلان/), { target: { value: campaign.body } });
    fireEvent.change(screen.getByLabelText(/شروع به وقت دستگاه/), { target: { value: '2099-05-14T03:30' } });
    fireEvent.change(screen.getByLabelText(/پایان به وقت دستگاه/), { target: { value: '2099-05-15T03:30' } });
    const preview = screen.getByRole('button', { name: 'مرور و تأیید زمان‌بندی پیامک' });
    expect(preview).toBeDisabled();
    fireEvent.change(screen.getByLabelText('حداکثر تعداد مخاطبان'), { target: { value: '۲۰' } });
    fireEvent.change(screen.getByLabelText('سقف بودجهٔ کمپین (ریال)'), { target: { value: '۹۹۹۹' } });
    expect(preview).toBeDisabled();
    fireEvent.change(screen.getByLabelText('سقف بودجهٔ کمپین (ریال)'), { target: { value: '۱۰۰۰۰' } });
    fireEvent.click(preview);
    expect(campaignApi).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و ثبت زمان‌بندی پیامک' }));
    await screen.findByText('زمان‌بندی کمپین در سرور ثبت شد.');
    expect(campaignApi.mock.calls[1]?.[1]?.body).toMatchObject({ channel: 'SMS', maxRecipients: 20, budgetIrr: 10000 });
    expect(screen.getByText(/تحویل قطعی نیست/)).toBeVisible();
  });
});
