/** Change the policy version whenever the scope or opt-out text changes. */
export const NEWSLETTER_CONSENT_VERSION = '20261225-v1';
export const NEWSLETTER_SMS_FOOTER = '\nایرانی یراق | لغو: https://iraniyaragh.com/newsletter/unsubscribe#';
export const NEWSLETTER_SMS_MAX_LENGTH = 200;
export const NEWSLETTER_UNSUBSCRIBE_TOKEN_LENGTH = 43;
/** The SMS.ir simple-send panel confirms automatically appended لغو11. The
 * bulk API's exact separators/encoding and carrier billing are not established.
 * Reserve 12 UTF-16 units conservatively; never append duplicate carrier copy. */
export const NEWSLETTER_SMS_PROVIDER_SUFFIX_RESERVE = 12;
export const NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH = NEWSLETTER_SMS_MAX_LENGTH - NEWSLETTER_SMS_PROVIDER_SUFFIX_RESERVE;
export const NEWSLETTER_SMS_MAX_BODY_LENGTH = NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH - NEWSLETTER_SMS_FOOTER.length - NEWSLETTER_UNSUBSCRIBE_TOKEN_LENGTH;

export type NewsletterSmsPolicy = Readonly<{
  apiKey: string;
  lineNumber: number;
  timeoutMs: number;
  maxRecipients: number;
  maxCostPerSendIrr: number;
  dailyMaxSends: number;
  minIntervalHours: number;
}>;

function integer(raw: string | undefined, min: number, max: number): number | null {
  if (raw === undefined || !/^\d+$/u.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

type Readiness = import('@iranyaragh/contracts').NewsletterSmsReadiness;

function inspect(env: NodeJS.ProcessEnv) {
  const apiKey = env.NEWSLETTER_SMS_API_KEY;
  const keyConfigured = Boolean(apiKey && !/[\s\p{Cc}]/u.test(apiKey));
  const lineNumber = integer(env.NEWSLETTER_SMS_LINE_NUMBER, 1, Number.MAX_SAFE_INTEGER);
  const timeoutMs = integer(env.NEWSLETTER_SMS_TIMEOUT_MS ?? '5000', 500, 10_000);
  const maxRecipients = integer(env.NEWSLETTER_SMS_MAX_RECIPIENTS, 1, 1000);
  const maxCostPerSendIrr = integer(env.NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR, 1, 1_000_000);
  const dailyMaxSends = integer(env.NEWSLETTER_SMS_DAILY_MAX_SENDS, 1, 1000);
  const minIntervalHours = integer(env.NEWSLETTER_SMS_MIN_INTERVAL_HOURS, 24, 720);
  const enabled = env.NEWSLETTER_SMS_ENABLED === 'true';
  const production = env.NODE_ENV === 'production';
  const providerModeAllowed = env.SMS_PROVIDER_MODE !== 'disabled';
  const approvedPolicy = env.NEWSLETTER_SMS_APPROVED_POLICY_VERSION === NEWSLETTER_CONSENT_VERSION;
  const missingFields: Readiness['missingFields'] = [];
  const blockingReasons: Readiness['blockingReasons'] = [];
  if (!production) blockingReasons.push('NOT_PRODUCTION');
  if (!providerModeAllowed) blockingReasons.push('SMS_PROVIDER_DISABLED');
  if (!enabled) { missingFields.push('NEWSLETTER_SMS_ENABLED'); blockingReasons.push('DISABLED'); }
  if (!approvedPolicy) { missingFields.push('NEWSLETTER_SMS_APPROVED_POLICY_VERSION'); blockingReasons.push('POLICY_NOT_APPROVED'); }
  const fields = {
    NEWSLETTER_SMS_API_KEY: keyConfigured, NEWSLETTER_SMS_LINE_NUMBER: lineNumber,
    NEWSLETTER_SMS_TIMEOUT_MS: timeoutMs, NEWSLETTER_SMS_MAX_RECIPIENTS: maxRecipients,
    NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: maxCostPerSendIrr, NEWSLETTER_SMS_DAILY_MAX_SENDS: dailyMaxSends,
    NEWSLETTER_SMS_MIN_INTERVAL_HOURS: minIntervalHours,
  } as const;
  for (const field of Object.keys(fields) as Array<keyof typeof fields>) if (!fields[field]) missingFields.push(field);
  if (!Object.values(fields).every(Boolean)) blockingReasons.push('INVALID_CONFIGURATION');
  const readiness: Readiness = { enabled, production, providerModeAllowed, approvedPolicy, keyConfigured,
    lineConfigured: lineNumber !== null, missingFields, blockingReasons };
  return { readiness, apiKey, lineNumber, timeoutMs, maxRecipients, maxCostPerSendIrr, dailyMaxSends, minIntervalHours };
}

/** Independent approval for promotional SMS. OTP configuration alone is not permission. */
export function newsletterSmsPolicy(env: NodeJS.ProcessEnv = process.env): NewsletterSmsPolicy | null {
  const state = inspect(env);
  if (state.readiness.blockingReasons.length) return null;
  return { apiKey: state.apiKey!, lineNumber: state.lineNumber!, timeoutMs: state.timeoutMs!,
    maxRecipients: state.maxRecipients!, maxCostPerSendIrr: state.maxCostPerSendIrr!,
    dailyMaxSends: state.dailyMaxSends!, minIntervalHours: state.minIntervalHours! };
}

/** Admin-only projection. Never spread inspected secret or line values into API responses. */
export function newsletterSmsReadiness(env: NodeJS.ProcessEnv = process.env) {
  const { readiness, maxRecipients, maxCostPerSendIrr, dailyMaxSends, minIntervalHours } = inspect(env);
  return { readiness, maxRecipients, maxCostPerSendIrr, dailyMaxSends, minIntervalHours };
}
