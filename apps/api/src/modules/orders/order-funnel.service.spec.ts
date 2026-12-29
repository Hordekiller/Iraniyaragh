import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { OrderReadService } from './order-read.service';
import { FUNNEL_POLICY, FUNNEL_COOKIE, funnelCookieDigest, requireFunnelOrigin } from './funnel-consent';
import type { Request } from 'express';
import { funnelConfig, funnelInput, OrderFunnelService } from './order-funnel.service';

const request = { event: 'purchase', consent: FUNNEL_POLICY, clientId: '123.456', sessionId: 789 };
const consent = 'f'.repeat(64);
const money = { currency: 'IRR', amount: '10000' };
const paid = {
  id: 'verified-order-123456789', status: 'PAID', payment: { latestStatus: 'PAID' },
  totals: { total: money }, truncation: { items: false },
  payments: [{ status: 'PAID', amount: money, id: 'private-gateway-id' }],
  items: [{ variantId: 'public-variant', quantity: 2, unitPrice: money }],
  address: { mobile: 'private-phone' },
};
beforeEach(() => {
  vi.stubEnv('GA4_FUNNEL_ENABLED', 'true');
  vi.stubEnv('GA4_FUNNEL_PRIVACY_APPROVED', 'true');
  vi.stubEnv('GA4_FUNNEL_ORIGIN', 'https://store.example');
  vi.stubEnv('GA4_FUNNEL_MEASUREMENT_ID', 'G-TEST123456');
  vi.stubEnv('GA4_FUNNEL_API_SECRET', 'fake-test-credential-only');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function fixture(order = paid) {
  const sql = vi.fn(async (seq: TemplateStringsArray) => seq.join('').includes('INSERT') ? 1 : 0);
  let claimed = false;
  let active = true;
  const query = vi.fn(async (seq: TemplateStringsArray) => {
    if (seq.join('').includes('SELECT EXISTS')) return [{ valid: active }];
    if (claimed) return [];
    claimed = true;
    return [{ orderId: paid.id, userId: 'owner', clientId: '123.456', consentDigest: consent, sessionId: '789' }];
  });
  const read = vi.fn().mockResolvedValue({ data: { order } });
  return { sql, read, query, setActive: (value: boolean) => { active = value; }, service: new OrderFunnelService(
    { $executeRaw: sql, $queryRaw: query } as unknown as PrismaService,
    { getCustomerOrder: read } as unknown as OrderReadService,
  ) };
}
describe('GA4 first-party receipt', () => {
  it('checks only existing consent capability without modifying evidence or sending events', async () => {
    const { service, query, sql, setActive, read } = fixture();
    await expect(service.consentActive()).resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
    await expect(service.consentActive(consent)).resolves.toBe(true);
    setActive(false);
    await expect(service.consentActive(consent)).resolves.toBe(false);
    expect(sql).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('fails closed without enablement, complete credentials, or expanded consent', async () => {
    expect(funnelConfig({})).toBeNull();
    expect(funnelInput({ ...request, contact: 'extra-field' })).toBeNull();
    expect(funnelInput({ ...request, consent: 'accepted' })).toBeNull();
    vi.stubEnv('GA4_FUNNEL_API_SECRET', '');
    const { service, read } = fixture();
    await expect(service.record('owner', paid.id, { ...request, event: 'begin_checkout' }, consent)).rejects.toMatchObject({ status: 404 });
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('emits a verified purchased order once from an authenticated, owned order', async () => {
    const { service, read } = fixture();
    await service.sweep();
    await service.sweep();
    expect(read).toHaveBeenCalledWith('owner', paid.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      client_id: '123.456',
      events: [{ name: 'purchase', params: {
        session_id: 789, engagement_time_msec: 1,
        items: [{ item_id: 'public-variant', quantity: 2 }], transaction_id: expect.stringMatching(/^[a-f0-9]{64}$/),
      } }],
    });
  });
  it('rejects pending/failed/nonmatching payments and refuses ownership failures', async () => {
    for (const order of [
      { ...paid, status: 'PENDING_PAYMENT' },
      { ...paid, payments: [{ ...paid.payments[0], status: 'FAILED' }] },
      { ...paid, payments: [{ ...paid.payments[0], amount: { ...money, amount: '1' } }] },
    ]) await fixture(order).service.sweep();
    const { service, read } = fixture();
    read.mockRejectedValue(new Error('not owned'));
    await expect(service.record('other', paid.id, { ...request, event: 'begin_checkout' }, consent)).rejects.toThrow('not owned');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects cross-origin and cross-site consent on a valid browser cookie', () => {
    const token = 'a'.repeat(43);
    const browser = (origin: string, site: string) => ({ headers: {
      origin, 'sec-fetch-site': site, cookie: FUNNEL_COOKIE + '=' + token,
    } }) as Request;
    expect(() => requireFunnelOrigin(browser('https://evil.example', 'same-site'), 'https://store.example')).toThrow();
    expect(() => requireFunnelOrigin(browser('https://store.example', 'cross-site'), 'https://store.example')).toThrow();
    const same = browser('https://store.example', 'same-origin');
    expect(() => requireFunnelOrigin(same, 'https://store.example')).not.toThrow();
    expect(funnelCookieDigest(same)).toMatch(/^[a-f0-9]{64}$/);
    expect(funnelCookieDigest(same)).not.toBe(token);
  });

  it('refuses to read order without a capability and suppresses dispatch if revoked just after claim', async () => {
    const pending = fixture({ ...paid, status: 'PENDING_PAYMENT' });
    await pending.service.record('owner', paid.id, { ...request, event: 'begin_checkout' });
    expect(pending.read).not.toHaveBeenCalled();
    const current = fixture();
    current.setActive(false);
    await current.service.sweep();
    expect(fetch).not.toHaveBeenCalled();
    expect(current.sql.mock.calls.some(([args]) => args.join('').includes('SUPPRESSED'))).toBe(true);
  });

  it('does not enable with credentials alone or an invalid origin', () => {
    vi.stubEnv('GA4_FUNNEL_STAGING_MODE', 'true');
    vi.stubEnv('GA4_FUNNEL_MEASUREMENT_ID', 'G-ERHW21LZXZ');
    expect(funnelConfig(process.env)).toBeNull();
    vi.stubEnv('GA4_FUNNEL_MEASUREMENT_ID', 'G-TEST123456');
    vi.stubEnv('GA4_FUNNEL_PRIVACY_APPROVED', 'false');
    expect(funnelConfig(process.env)).toBeNull();
    vi.stubEnv('GA4_FUNNEL_PRIVACY_APPROVED', 'true');
    for (const origin of ['http://store.example', 'https://store.example/', 'https://store.example/private']) {
      vi.stubEnv('GA4_FUNNEL_ORIGIN', origin);
      expect(funnelConfig(process.env)).toBeNull();
    }
  });

  it('continues independent analytics candidates after a bounded internal error', async () => {
    const { service, read, query } = fixture();
    const item = { orderId: paid.id, userId: 'owner', clientId: '123.456', consentDigest: consent, sessionId: '789' };
    query.mockResolvedValueOnce([{ ...item, orderId: 'other-order-123456789' }, item]);
    read.mockRejectedValueOnce(new Error('server-only failure'));
    vi.useFakeTimers();
    const log = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await service.sweep();
      expect(fetch).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60_000);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('"preclaim_failed":1'));
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/server-only|123456789|owner|123\.456/);
    } finally { log.mockRestore(); vi.useRealTimers(); }
  });

  it('counts a successfully created pending checkout but does not claim a purchase', async () => {
    await fixture({ ...paid, status: 'PENDING_PAYMENT' }).service.record('owner', paid.id, { ...request, event: 'begin_checkout' }, consent);
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(JSON.parse(String(init?.body)).events[0]).toMatchObject({ name: 'begin_checkout' });
    expect(init?.body).not.toMatch(/transaction_id|IRR|private-/);
  });
});
