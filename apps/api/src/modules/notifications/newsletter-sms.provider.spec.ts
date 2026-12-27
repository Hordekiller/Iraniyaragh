import { describe, expect, it, vi } from 'vitest';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { canonicalSmsIrMessageId } from './sms-ir-message-id';

const policy = { apiKey: 'fixture-key', lineNumber: 3000000000, timeoutMs: 100, maxRecipients: 10, maxCostPerSendIrr: 100, dailyMaxSends: 10, minIntervalHours: 24 };
const providerPackId = 'd5b1af32-c14c-45a7-87d3-8d63eb04f345';

describe('Canonical SMS.ir Int64 identifier parity across adapters', () => {
  it.each([1, Number.MAX_SAFE_INTEGER, '1', '9007199254740993', '9223372036854775807'])('accepts exact identifier %j', async id => {
    expect(canonicalSmsIrMessageId(id)).toBe(String(id));
    const fetcher = vi.fn(async () => Response.json({ status: 1, data: { messageIds: [id], packId: providerPackId } }));
    expect(await new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z')).send('+989120000000', 'test')).toEqual({ status: 'SUBMITTED', providerMessageId: String(id), providerPackId });
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null, undefined, {}, '0', '01', '+1', '1e3', '1\n', ' 1', '۱', '9223372036854775808', '99999999999999999999999999999999'])('rejects ambiguous identifier %j', async id => {
    expect(canonicalSmsIrMessageId(id)).toBeNull();
    const fetcher = vi.fn(async () => Response.json({ status: 1, data: { messageIds: [id], packId: providerPackId } }));
    expect(await new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z')).send('+989120000000', 'test')).toMatchObject({ status: 'UNKNOWN' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
