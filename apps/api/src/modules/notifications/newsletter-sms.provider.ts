import { canonicalSmsIrMessageId } from './sms-ir-message-id';
import { NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH, type NewsletterSmsPolicy } from './newsletter-policy';

import { newsletterSmsSendWindow } from './newsletter-sms-guard';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
export type NewsletterSmsResult =
  | { status: 'SUBMITTED'; providerMessageId: string; providerPackId: string }
  | { status: 'FAILED'; reason: 'DESTINATION' | 'REJECTED' }
  | { status: 'UNKNOWN'; reason: 'PROVIDER_RESULT_UNKNOWN' }
  // Only returned before the first external call. No provider request occurred.
  | { status: 'DEFERRED'; reason: 'QUIET_HOURS' };

/** Uses the official SMS.ir line API, not the OTP/verify endpoint.
 * A request is never retried after an ambiguous outcome; accepted is not handset delivery.
 * Source: https://github.com/IPeCompany/SmsPanelV2.TypeScript
 */
export class NewsletterSmsProvider {
  constructor(private readonly policy: NewsletterSmsPolicy, private readonly fetcher: FetchLike = fetch, private readonly clock: () => Date = () => new Date()) {}

  async send(destination: string, body: string): Promise<NewsletterSmsResult> {
    if (!/^\+989\d{9}$/u.test(destination) || !body || body.length > NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH) return { status: 'FAILED', reason: 'DESTINATION' };
    // Recheck at the irreversible provider boundary, after the database claim.
    // No async work or scheduling occurs between the final check and fetch.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.policy.timeoutMs);
    const unknown: NewsletterSmsResult = { status: 'UNKNOWN', reason: 'PROVIDER_RESULT_UNKNOWN' };
    try {
      if (!newsletterSmsSendWindow(this.clock())) return { status: 'DEFERRED', reason: 'QUIET_HOURS' };
      const response = await this.fetcher('https://api.sms.ir/v1/send/bulk', {
        method: 'POST', redirect: 'error', signal: abort.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': this.policy.apiKey },
        // One recipient per request. Provider schedules are not used; this preserves local consent rechecks.
        body: JSON.stringify({ lineNumber: this.policy.lineNumber, messageText: body, mobiles: [destination.slice(3)], sendDateTime: null }),
      });
      if ([408, 429].includes(response.status) || response.status >= 500) {
        await response.body?.cancel().catch(() => undefined);
        return unknown;
      }
      if (!response.body) return unknown;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let content = '', received = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          received += chunk.value.byteLength;
          if (received > 32 * 1024) { await reader.cancel(); return unknown; }
          content += decoder.decode(chunk.value, { stream: true });
        }
        content += decoder.decode();
      } finally { reader.releaseLock(); }
      const result = JSON.parse(content) as { status?: unknown; data?: { packId?: unknown; messageIds?: unknown } };
      if (result.status === 1 && response.ok) {
        const ids = result.data?.messageIds;
        const pack = result.data?.packId;
        if (!Array.isArray(ids) || ids.length !== 1) return unknown;
        const id = canonicalSmsIrMessageId(ids[0]);
        if (id && typeof pack === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(pack))
          return { status: 'SUBMITTED', providerMessageId: id, providerPackId: pack };
        return unknown;
      }
      // An envelope that simultaneously indicates an error and provider-side
      // message/pack evidence is contradictory, not a definite rejection.
      if (result.data?.packId != null || Array.isArray(result.data?.messageIds) && result.data.messageIds.some(id => id != null && id !== 0)) return unknown;
      if (typeof result.status === 'number' && [10,11,12,13,14,101,102,103,104,105,106,107,108,109,110,111,112,114,115,116,117,118,123].includes(result.status))
        return { status: 'FAILED', reason: 'REJECTED' };
      return unknown;
    } catch {
      return unknown;
    } finally { clearTimeout(timer); }
  }
}
