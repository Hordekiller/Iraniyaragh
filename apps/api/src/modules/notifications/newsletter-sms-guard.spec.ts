import { describe, expect, it, vi } from 'vitest';
import { automaticAlertSource, newsletterAutomaticAlertCutoff, newsletterCampaignCutoff, newsletterSmsSendWindow } from './newsletter-sms-guard';
import { NEWSLETTER_SMS_MAX_BODY_LENGTH, NEWSLETTER_SMS_MAX_LENGTH, NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH, NEWSLETTER_SMS_PROVIDER_SUFFIX_RESERVE } from './newsletter-policy';
import { composeNewsletterSms, newsletterSmsText } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';

const policy = { apiKey: 'fixture', lineNumber: 123, timeoutMs: 100, maxRecipients: 20, maxCostPerSendIrr: 10000, dailyMaxSends: 20, minIntervalHours: 168 };
const now = new Date('2026-12-27T06:00:00.000Z');
const packId = '00000000-0000-4000-8000-000000000001';
describe('independent marketing activation and Tehran quiet hours', () => {
  it.each([
    ['2026-12-27T18:29:59.999Z', true], // Tehran 21:59:59.999
    ['2026-12-27T18:30:00.000Z', false], // Tehran 22:00
    ['2026-12-28T04:29:59.999Z', false], // Tehran 07:59:59.999
    ['2026-12-28T04:30:00.000Z', true], // Tehran 08:00
    ['2026-12-27T20:30:00.000Z', false], // midnight Tehran
  ])('blocks only the provider quiet window at %s', async (instant, allowed) => {
    const time = new Date(instant);
    expect(newsletterSmsSendWindow(time)).toBe(allowed);
    const fetcher = vi.fn(async () => Response.json({ status: 1, data: { packId, messageIds: ['123'] } }));
    const body = composeNewsletterSms('خبر', 'A'.repeat(43));
    const result = await new NewsletterSmsProvider(policy, fetcher, () => time).send('+989120000000', body);
    if (allowed) {
      expect(result.status).toBe('SUBMITTED');
      expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.sms.ir/v1/send/bulk',
        expect.objectContaining({ body: expect.stringContaining('newsletter/unsubscribe#') }));
    } else {
      expect(result).toEqual({ status: 'DEFERRED', reason: 'QUIET_HOURS' });
      expect(fetcher).not.toHaveBeenCalled();
    }
  });
  it('fails closed on invalid clock and leaves independent scopes default off', () => {
    expect(newsletterSmsSendWindow(new Date(NaN))).toBe(false);
    expect(newsletterCampaignCutoff(now, {})).toBeNull();
    expect(newsletterAutomaticAlertCutoff(now, {})).toBeNull();
    const cutoff = '2026-12-27T05:00:00.000Z';
    expect(newsletterCampaignCutoff(now, { NEWSLETTER_SMS_CAMPAIGNS_ENABLED: 'true', NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE: cutoff })).toEqual(new Date(cutoff));
    expect(newsletterAutomaticAlertCutoff(now, { NEWSLETTER_SMS_CAMPAIGNS_ENABLED: 'true', NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE: cutoff })).toBeNull();
    expect(newsletterAutomaticAlertCutoff(now, { NEWSLETTER_SMS_AUTOMATIC_ALERTS_ENABLED: 'true', NEWSLETTER_SMS_AUTOMATIC_ALERTS_NOT_BEFORE: cutoff })).toEqual(new Date(cutoff));
    for (const invalid of ['bad', '2026-02-30T00:00:00.000Z', '2026-12-27T07:00:00.000Z', '2026-12-27T05:00:00Z']) {
      expect(newsletterCampaignCutoff(now, { NEWSLETTER_SMS_CAMPAIGNS_ENABLED: 'true', NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE: invalid })).toBeNull();
    }
    expect(automaticAlertSource('commerce-watch:STOCK:v:w')).toBe(true);
    expect(automaticAlertSource('commerce-cart:c:1')).toBe(true);
    expect(automaticAlertSource('newsletter-welcome:coupon')).toBe(false);
    expect(automaticAlertSource('review-invitation:p')).toBe(false);
  });
  it('reserves a conservative carrier suffix without duplicating it or presuming a tariff', async () => {
    expect(NEWSLETTER_SMS_PROVIDER_SUFFIX_RESERVE).toBe(12);
    expect(NEWSLETTER_SMS_MAX_BODY_LENGTH).toBe(78);
    const body = 'ی'.repeat(NEWSLETTER_SMS_MAX_BODY_LENGTH);
    const text = composeNewsletterSms(body, 'B'.repeat(43));
    expect(text.length).toBe(NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH);
    expect(text.length + NEWSLETTER_SMS_PROVIDER_SUFFIX_RESERVE).toBe(NEWSLETTER_SMS_MAX_LENGTH);
    expect(text).not.toMatch(/لغو[‎]?11/u);
    expect(() => newsletterSmsText(body + 'ی')).toThrow('exceeds approved limits');
    const fetcher = vi.fn();
    expect(await new NewsletterSmsProvider(policy, fetcher, () => now).send('+989120000000', text + 'ی')).toMatchObject({ status: 'FAILED' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
