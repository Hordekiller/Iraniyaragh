/** Provider-confirmed promotional quiet hours (Iran local time). Unknown
 * clock/time zone fails closed. Transactional OTP/order SMS do not use this. */
const tehranHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Tehran', hour: '2-digit', hourCycle: 'h23',
});

export function newsletterSmsSendWindow(now: Date): boolean {
  if (!Number.isFinite(now.getTime())) return false;
  const hour = Number(tehranHour.format(now));
  return Number.isInteger(hour) && hour >= 8 && hour < 22;
}

function activationCutoff(enabled: string | undefined, raw: string | undefined, now: Date): Date | null {
  if (enabled !== 'true' || !raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(raw)) return null;
  const cutoff = new Date(raw);
  return Number.isFinite(cutoff.getTime()) && cutoff.toISOString() === raw && cutoff <= now ? cutoff : null;
}

/** Explicit campaign approval is separate from membership and provider readiness.
 * The cutoff excludes earlier scheduled campaigns and stale pending rows. */
export function newsletterCampaignCutoff(now = new Date(), env: NodeJS.ProcessEnv = process.env): Date | null {
  return activationCutoff(env.NEWSLETTER_SMS_CAMPAIGNS_ENABLED, env.NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE, now);
}

/** Existing individually chosen in-app alerts do not imply permission to enable
 * automatic marketing SMS copies. No historical watch/cart backfill. */
export function newsletterAutomaticAlertCutoff(now = new Date(), env: NodeJS.ProcessEnv = process.env): Date | null {
  return activationCutoff(env.NEWSLETTER_SMS_AUTOMATIC_ALERTS_ENABLED, env.NEWSLETTER_SMS_AUTOMATIC_ALERTS_NOT_BEFORE, now);
}

export function automaticAlertSource(sourceKey: string): boolean {
  return sourceKey.startsWith('commerce-cart:') || sourceKey.startsWith('commerce-watch:');
}
