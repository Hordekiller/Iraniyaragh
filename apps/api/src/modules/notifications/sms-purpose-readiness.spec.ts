import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { smsPurposeReadiness } from './sms-purpose-readiness';
import { EnvironmentSmsSettingsStore } from './environment-sms-settings.store';
import { newsletterSmsPolicy, newsletterSmsReadiness, NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';

const date = '2026-12-24T00:00:00.000Z';
const now = Date.parse('2026-12-25T00:00:00.000Z');
const all = { NODE_ENV: 'production', SMS_PROVIDER_MODE: 'smsir', SMS_IR_API_KEY: 'private-unit-key',
  SMS_IR_OTP_TEMPLATE_ID: 1, SMS_IR_ORDER_PAID_TEMPLATE_ID: 2, SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 3,
  SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: 4, SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 5,
  SMS_IR_ORDER_CANCELLED_TEMPLATE_ID: 6, SMS_IR_ORDER_EXPIRED_TEMPLATE_ID: 7, SMS_IR_ORDER_READY_TEMPLATE_ID: 8,
  SMS_IR_SHIPMENT_TRACKING_ENABLED: true, SMS_IR_SHIPMENT_TRACKING_FROM: date,
  SMS_IR_ORDER_STATUS_ENABLED: true, SMS_IR_ORDER_STATUS_FROM: date,
  SMS_IR_DELIVERY_REPORT_ENABLED: true, SMS_IR_DELIVERY_REPORT_FROM: date,
  SMS_IR_TEST_SEND_ENABLED: true, SMS_IR_TEST_MOBILE: '+989120000000' };

describe('safe transactional readiness projection', () => {
  it('shows all configured purposes without provider calls or destination/key exposure', async () => {
    const provider = { send: vi.fn(), checkHealth: vi.fn(), getDeliveryReport: vi.fn() };
    const operator = { send: vi.fn() };
    const subject = new EnvironmentSmsSettingsStore(new ConfigService(all), provider, operator);
    const readiness = (await subject.read()).purposeReadiness!;
    expect(Object.keys(readiness)).toHaveLength(10);
    expect(Object.values(readiness).every(p => p.ready)).toBe(true);
    expect(readiness.shipmentTracking).toMatchObject({ configured: true, gateEnabled: true, cutoffUtc: date });
    expect(JSON.stringify(readiness)).not.toContain(all.SMS_IR_TEST_MOBILE);
    expect(JSON.stringify(readiness)).not.toContain(all.SMS_IR_API_KEY);
    expect(provider.send).not.toHaveBeenCalled();
    expect(provider.checkHealth).not.toHaveBeenCalled();
    expect(provider.getDeliveryReport).not.toHaveBeenCalled();
    expect(operator.send).not.toHaveBeenCalled();
  });
  it('does not change established OTP readiness when optional tracking collides', () => {
    const result = smsPurposeReadiness(new ConfigService({ ...all, SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 1 }), null, true, true, true, now);
    expect(result.otp.ready).toBe(true);
    expect(result.shipmentTracking).toMatchObject({ ready: false, blockingReasons: ['TEMPLATE_DUPLICATE'] });
    expect(result.orderReady.ready).toBe(false);
  });
  it('distinguishes disabled, missing, malformed, future and provider capability states', () => {
    const result = smsPurposeReadiness(new ConfigService({ ...all, SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: null,
      SMS_IR_ORDER_READY_TEMPLATE_ID: -1, SMS_IR_SHIPMENT_TRACKING_FROM: 'invalid', SMS_IR_ORDER_STATUS_FROM: '2026-12-26T00:00:00.000Z',
      SMS_IR_DELIVERY_REPORT_ENABLED: false, SMS_IR_TEST_SEND_ENABLED: false, SMS_IR_TEST_MOBILE: 'invalid' }), null, false, false, false, now);
    expect(result.shipmentTracking.blockingReasons).toEqual(expect.arrayContaining(['PROVIDER_NOT_CONFIGURED','TEMPLATE_MISSING','INVALID_CUTOFF']));
    expect(result.orderReady.blockingReasons).toContain('TEMPLATE_INVALID');
    expect(result.orderReady.cutoffUtc).toBe('2026-12-26T00:00:00.000Z');
    expect(result.deliveryReport.blockingReasons).toEqual(expect.arrayContaining(['DISABLED','PROVIDER_CAPABILITY_MISSING']));
    expect(result.testSend.blockingReasons).toEqual(expect.arrayContaining(['DISABLED','TEST_DESTINATION_MISSING','PROVIDER_CAPABILITY_MISSING']));
    expect(result.shipmentTracking.cutoffUtc).toBeNull();
  });
  it('reflects stored IDs and compatibility warning without rejecting a historical wide ID', () => {
    const stored = { otpTemplateId: 3000000000, orderPaidTemplateId: null, shipmentDispatchedTemplateId: 3, shipmentDeliveredTemplateId: 4,
      shipmentTrackingTemplateId: 5, orderCancelledTemplateId: 6, orderExpiredTemplateId: 7, orderReadyTemplateId: 8, version: 1, updatedAt: null };
    const result = smsPurposeReadiness(new ConfigService(all), stored, true, true, true, now);
    expect(result.otp).toMatchObject({ configured: true, warnings: ['TEMPLATE_ID_INT32_COMPATIBILITY'] });
    expect(result.orderPaid).toMatchObject({ configured: false, blockingReasons: ['BASE_TEMPLATES_NOT_READY','TEMPLATE_MISSING'] });
    expect(result.testSend.blockingReasons).toContain('BASE_TEMPLATES_NOT_READY');
  });
});

describe('commercial readiness independently from activation', () => {
  const env = { NODE_ENV: 'production', SMS_PROVIDER_MODE: 'smsir', NEWSLETTER_SMS_ENABLED: 'true',
    NEWSLETTER_SMS_APPROVED_POLICY_VERSION: NEWSLETTER_CONSENT_VERSION, NEWSLETTER_SMS_API_KEY: 'marketing-private-key',
    NEWSLETTER_SMS_LINE_NUMBER: '999999999999', NEWSLETTER_SMS_TIMEOUT_MS: '5000', NEWSLETTER_SMS_MAX_RECIPIENTS: '10',
    NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '100', NEWSLETTER_SMS_DAILY_MAX_SENDS: '50', NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '24' };
  it('reports valid caps while disabled, with no marketing key or line value', () => {
    const paused = { ...env, NEWSLETTER_SMS_ENABLED: 'false' };
    const result = newsletterSmsReadiness(paused);
    expect(result).toMatchObject({ maxRecipients: 10, maxCostPerSendIrr: 100, dailyMaxSends: 50, minIntervalHours: 24,
      readiness: { enabled: false, keyConfigured: true, lineConfigured: true, blockingReasons: ['DISABLED'], missingFields: ['NEWSLETTER_SMS_ENABLED'] } });
    expect(JSON.stringify(result)).not.toContain(env.NEWSLETTER_SMS_API_KEY);
    expect(JSON.stringify(result)).not.toContain(env.NEWSLETTER_SMS_LINE_NUMBER);
    expect(newsletterSmsPolicy(paused)).toBeNull();
    expect(newsletterSmsPolicy(env)).not.toBeNull();
    expect(newsletterSmsReadiness(env).readiness.blockingReasons).toEqual([]);
  });
  it('lists invalid fields and independent gate reasons, without leaking values', () => {
    const malformed = { ...env, NODE_ENV: 'staging', SMS_PROVIDER_MODE: 'disabled', NEWSLETTER_SMS_APPROVED_POLICY_VERSION: 'bad',
      NEWSLETTER_SMS_API_KEY: 'bad key', NEWSLETTER_SMS_LINE_NUMBER: 'bad', NEWSLETTER_SMS_TIMEOUT_MS: '0',
      NEWSLETTER_SMS_MAX_RECIPIENTS: 'Infinity', NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '0',
      NEWSLETTER_SMS_DAILY_MAX_SENDS: '9999', NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '1' };
    const result = newsletterSmsReadiness(malformed);
    expect(result.readiness.blockingReasons).toEqual(['NOT_PRODUCTION','SMS_PROVIDER_DISABLED','POLICY_NOT_APPROVED','INVALID_CONFIGURATION']);
    expect(result.readiness.missingFields).toEqual(['NEWSLETTER_SMS_APPROVED_POLICY_VERSION','NEWSLETTER_SMS_API_KEY','NEWSLETTER_SMS_LINE_NUMBER',
      'NEWSLETTER_SMS_TIMEOUT_MS','NEWSLETTER_SMS_MAX_RECIPIENTS','NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR','NEWSLETTER_SMS_DAILY_MAX_SENDS','NEWSLETTER_SMS_MIN_INTERVAL_HOURS']);
    expect(result.maxRecipients).toBeNull();
    expect(newsletterSmsPolicy(malformed)).toBeNull();
  });
});
