import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SmsSettingsSnapshot } from '@iranyaragh/contracts';
import { SmsReadinessPanel } from './SmsReadinessPanel';

describe('SMS readiness panel', () => {
  it('reports unknown when an older server does not expose purpose readiness', () => {
    render(<SmsReadinessPanel />);
    expect(screen.getAllByText('وضعیت نامشخص')).toHaveLength(10);
    expect(screen.getByText(/نسخهٔ سرور هنوز جزئیات آمادگی/)).toBeVisible();
  });

  it('distinguishes locally ready and blocked purposes without accepting provider approval as proven', () => {
    const ready = { ready: true, configured: true, gateEnabled: true, cutoffUtc: null, blockingReasons: [], warnings: [] };
    const pending = { ready: false, configured: false, gateEnabled: false, cutoffUtc: '2026-12-25T10:00:00Z',
      blockingReasons: ['TEMPLATE_MISSING','DISABLED','INVALID_CUTOFF','UNKNOWN'], warnings: ['TEMPLATE_ID_INT32_COMPATIBILITY','UNKNOWN'] };
    const purposeReadiness = {
      otp: ready, orderPaid: ready, shipmentDispatched: ready, shipmentDelivered: ready,
      shipmentTracking: pending, orderCancelled: pending, orderExpired: pending, orderReady: pending,
      deliveryReport: pending, testSend: pending,
    } as unknown as NonNullable<SmsSettingsSnapshot['purposeReadiness']>;
    render(<SmsReadinessPanel readiness={purposeReadiness} />);
    expect(screen.getAllByText('پیش‌شرط‌ها تکمیل است')).toHaveLength(4);
    expect(screen.getAllByText('آماده نیست')).toHaveLength(6);
    expect(screen.getAllByText(/شناسهٔ قالب را/)).toHaveLength(6);
    expect(screen.getAllByText(/زمان شروع پایش/)).toHaveLength(6);
    expect(screen.getAllByText(/یکی از پیش‌شرط‌های سرور/)).toHaveLength(6);
    expect(screen.getAllByText(/سازگاری شناسهٔ قالب/)).toHaveLength(6);
    expect(screen.getByText(/تأیید قالب یا تحویل پیام توسط SMS.ir هنوز باید جداگانه/)).toBeVisible();
  });
});
