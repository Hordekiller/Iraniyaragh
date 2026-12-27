import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { NewsletterAdminStatus } from '@iranyaragh/contracts';
import { NewsletterAdminPanel } from './NewsletterAdminPanel';

const status: NewsletterAdminStatus = {
  consentVersion: 'v1',
  channels: {
    sms: {
      available: false, subscribed: 2, maxRecipients: 10, maxCostPerSendIrr: 1000,
      dailyMaxSends: 50, minIntervalHours: 24,
      readiness: {
        enabled: false, production: true, providerModeAllowed: true, approvedPolicy: false,
        keyConfigured: true, lineConfigured: false,
        blockingReasons: ['DISABLED','POLICY_NOT_APPROVED','INVALID_CONFIGURATION'],
        missingFields: ['NEWSLETTER_SMS_LINE_NUMBER','NEWSLETTER_SMS_APPROVED_POLICY_VERSION'],
      },
    },
    email: { available: false, subscribed: 0 },
  },
};

describe('SMS-only newsletter configuration status', () => {
  it('shows actionable blockers, caps and no email card or secret values', () => {
    const refresh = vi.fn();
    render(<NewsletterAdminPanel status={status} error={false} refresh={refresh} />);
    expect(screen.getByText('در انتظار فعال‌سازی معتبر')).toBeVisible();
    expect(screen.getByText(/مجوز فعال‌سازی خبرنامه در سرور ثبت نشده/)).toBeVisible();
    expect(screen.getByText(/نیازمند بررسی: خط ارسال تبلیغاتی مجاز/)).toBeVisible();
    expect(screen.getByText(/سقف هر کمپین پیامکی/)).toBeVisible();
    expect(screen.queryByText('ایمیل')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /دریافت دوباره/ }));
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('reports automatic marketing alerts for the last 30 days without asserting a currency', () => {
    render(<NewsletterAdminPanel status={{...status,channels:{...status.channels,sms:{...status.channels.sms,
      alertReport:{reportEnabled:false,submitted:3,dispatchUnknown:1,dispatchFailed:0,handsetDelivered:1,
        handsetNotDelivered:0,carrierPending:1,reportUnknown:1,providerCostCount:1,providerCostTotal:'10.12345678'}
    }}}} error={false} refresh={vi.fn()} />);
    expect(screen.getByText(/گزارش پیامک‌های خودکار/)).toBeVisible();
    expect(screen.getByText(/10\.12345678/)).toBeVisible();
    expect(screen.getByText(/واحد و تسویه نهایی تأیید نشده/)).toBeVisible();
  });
  it('shows active collection and missing provider cost as unknown', () => {
    render(<NewsletterAdminPanel status={{...status,channels:{...status.channels,sms:{...status.channels.sms,
      alertReport:{reportEnabled:true,submitted:0,dispatchUnknown:0,dispatchFailed:0,handsetDelivered:0,
        handsetNotDelivered:0,carrierPending:0,reportUnknown:0,providerCostCount:0,providerCostTotal:null}
    }}}} error={false} refresh={vi.fn()} />);
    expect(screen.getByText(/گزارش تحویل: فعال/)).toBeVisible();
    expect(screen.getByText(/هزینه گزارش‌شده: نامشخص/)).toBeVisible();
  });
  it('labels older server readiness as unconfirmed and never shows email', () => {
    render(<NewsletterAdminPanel status={{ ...status, channels: { ...status.channels, sms: { ...status.channels.sms, readiness: undefined } } }} error={false} refresh={vi.fn()} />);
    expect(screen.getByText(/جزئیات آمادگی از این نسخهٔ سرور/)).toBeVisible();
    expect(screen.queryByText('ایمیل')).not.toBeInTheDocument();
  });
});

describe('marketing readiness transitions', () => {
  it('shows ready local configuration separately from delivery and hides blocker list', () => {
    const readiness = { enabled: true, production: true, providerModeAllowed: true, approvedPolicy: true,
      keyConfigured: true, lineConfigured: true, blockingReasons: [], missingFields: [] };
    render(<NewsletterAdminPanel status={{ ...status, channels: { ...status.channels, sms: {
      ...status.channels.sms, available: true, readiness,
    } } }} error={false} refresh={vi.fn()} />);
    expect(screen.getByText('آمادهٔ زمان‌بندی')).toBeVisible();
    expect(screen.queryByText(/نیازمند بررسی:/)).not.toBeInTheDocument();
    expect(screen.getByText(/آمادگی تنظیمات به معنی تأیید خط یا اعتبار حساب/)).toBeVisible();
  });
  it('distinguishes ready SMS enrollment from paused campaign authorization', () => {
    const readiness = { enabled: true, production: true, providerModeAllowed: true, approvedPolicy: true,
      keyConfigured: true, lineConfigured: true, blockingReasons: [], missingFields: [] };
    const props = { error:false, refresh:vi.fn() };
    const withReadyMembership = {...status,channels:{...status.channels,sms:{...status.channels.sms,readiness,available:false}}};
    const {rerender} = render(<NewsletterAdminPanel status={withReadyMembership} {...props} />);
    expect(screen.getByText(/عضویت پیامکی آماده است؛ مجوز و زمان شروع مستقل کمپین هنوز تأیید نشده است/)).toBeVisible();
    expect(screen.queryByText('آمادهٔ زمان‌بندی')).not.toBeInTheDocument();
    rerender(<NewsletterAdminPanel status={{...withReadyMembership,channels:{...withReadyMembership.channels,sms:{...withReadyMembership.channels.sms,available:true}}}} {...props} />);
    expect(screen.queryByText(/عضویت پیامکی آماده است؛/)).not.toBeInTheDocument();
    expect(screen.getByText('آمادهٔ زمان‌بندی')).toBeVisible();
  });
  it('uses safe generic labels for unsupported future reason/field values', () => {
    const readiness = {
      enabled: false, production: false, providerModeAllowed: false, approvedPolicy: false,
      keyConfigured: false, lineConfigured: false, blockingReasons: ['constructor'], missingFields: ['__proto__'],
    } as unknown as NonNullable<NewsletterAdminStatus['channels']['sms']['readiness']>;
    render(<NewsletterAdminPanel status={{ ...status, channels: { ...status.channels, sms: {
      ...status.channels.sms, readiness,
    } } }} error={false} refresh={vi.fn()} />);
    expect(screen.getByText(/مانع ناشناخته/)).toBeVisible();
    expect(screen.getByText(/نیازمند بررسی: تنظیم ضروری/)).toBeVisible();
    expect(screen.queryByText(/constructor|__proto__/)).not.toBeInTheDocument();
  });
});

it('reports welcome commissioning blockers without advertising an active reward', () => {
  render(<NewsletterAdminPanel status={{ ...status, welcomeCoupon: { ready: false, blockingReason: 'PROMOTION_REVISION_CHANGED' } }} error={false} refresh={vi.fn()} />);
  expect(screen.getByText('آمادگی هدیه عضویت')).toBeVisible();
  expect(screen.getByText(/شرایط پیشنهاد تغییر کرده/)).toBeVisible();
});

it('distinguishes readiness from entitlement and suppresses unknown diagnostic values', () => {
  const props = { error: false, refresh: vi.fn() };
  const { rerender } = render(<NewsletterAdminPanel {...props} status={{ ...status, welcomeCoupon: { ready: true, blockingReason: null } }} />);
  expect(screen.getByText(/تخصیص و تخفیف نهایی تضمین نمی‌شود/)).toBeVisible();
  rerender(<NewsletterAdminPanel {...props} status={{ ...status, welcomeCoupon: { ready: false, blockingReason: 'constructor' as never } }} />);
  expect(screen.getByText(/آمادگی هدیه نیازمند بررسی است/)).toBeVisible();
  expect(screen.queryByText(/constructor/)).toBeNull();
});


it('distinguishes automatic welcome SMS approval from account-only and actual delivery', () => {
  const props = { error: false, refresh: vi.fn() };
  const { rerender } = render(<NewsletterAdminPanel {...props} status={{ ...status, welcomeCoupon: { ready: true, blockingReason: null, smsDeliveryReady: false } }} />);
  expect(screen.getByText(/ارسال خودکار کد با پیامک: غیرفعال یا تأیید نشده/)).toBeVisible();
  rerender(<NewsletterAdminPanel {...props} status={{ ...status, welcomeCoupon: { ready: true, blockingReason: null, smsDeliveryReady: true } }} />);
  expect(screen.getByText(/آماده زمان‌بندی \(تحویل تضمین نمی‌شود\)/)).toBeVisible();
});

it('shows review invitation approval blockers and distinguishes readiness from actual delivery', () => {
  const { rerender } = render(<NewsletterAdminPanel status={{ ...status, reviewInvitations: { ready: false, blockingReason: 'POLICY_NOT_APPROVED' } }} error={false} refresh={vi.fn()} />);
  expect(screen.getByText('دعوت پیامکی ثبت نظر پس از تحویل')).toBeVisible();
  expect(screen.getByText(/نسخهٔ رضایت و متن دعوت ثبت نظر تأیید نشده/)).toBeVisible();
  rerender(<NewsletterAdminPanel status={{ ...status, reviewInvitations: { ready: true, blockingReason: null } }} error={false} refresh={vi.fn()} />);
  expect(screen.getByText(/آمادهٔ زمان‌بندی با رضایت جداگانهٔ مشتری؛ تحویل پیام تضمین نمی‌شود/)).toBeVisible();
  rerender(<NewsletterAdminPanel status={{ ...status, reviewInvitations: { ready: false, blockingReason: 'future' as never } }} error={false} refresh={vi.fn()} />);
  expect(screen.getByText(/آمادگی نیازمند بررسی است/)).toBeVisible();
});
