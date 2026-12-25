import { describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { NewsletterUnsubscribeService, newsletterUnsubscribeTokenHash } from './newsletter-unsubscribe.service';
import { NewsletterUnsubscribeController } from './newsletter-unsubscribe.controller';
import { RateLimitException } from '../auth/rate-limit.service';

describe('newsletter direct withdrawal', () => {
  const token = randomBytes(32).toString('base64url');
  const target = { userId: 'fixture-user', consentGeneration: 3, channel: 'SMS', claimedAt: new Date() };
  const harness = () => {
    const tx = {
      newsletterDelivery: { findUnique: vi.fn().mockResolvedValue(target) },
      newsletterConsent: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const db = { $transaction: async (fn: (arg: typeof tx) => unknown) => fn(tx) };
    const audit = { record: vi.fn() };
    return { tx, audit, service: new NewsletterUnsubscribeService(db as never, audit as never) };
  };
  it('uses a one-way, purpose-bound digest, exact generation and no raw secret in audit', async () => {
    const { service, tx, audit } = harness();
    const digest = newsletterUnsubscribeTokenHash(token);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(digest).not.toContain(token);
    expect(await service.revoke(token)).toEqual({ processed: true });
    expect(tx.newsletterDelivery.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { unsubscribeTokenHash: digest } }));
    expect(tx.newsletterConsent.updateMany).toHaveBeenCalledWith({
      where: { userId: target.userId, channel: 'SMS', version: 3, optedInAt: { not: null } },
      data: { optedInAt: null, version: { increment: 1 } },
    });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(token);
  });
  it('gives the same result for malformed, unknown, replayed, or stale capability', async () => {
    const { service, tx, audit } = harness();
    expect(await service.revoke('bad-token')).toEqual({ processed: true });
    expect(tx.newsletterDelivery.findUnique).not.toHaveBeenCalled();
    tx.newsletterDelivery.findUnique.mockResolvedValueOnce(null);
    expect(await service.revoke(token)).toEqual({ processed: true });
    expect(tx.newsletterConsent.updateMany).not.toHaveBeenCalled();
    tx.newsletterConsent.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await service.revoke(token)).toEqual({ processed: true });
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('rate-limits the trusted proxy IP before touching the capability and does not require authentication', async () => {
    const service = { revoke: vi.fn().mockResolvedValue({ processed: true }) };
    const limits = { enforce: vi.fn().mockResolvedValue({ allowed: true }) };
    const controller = new NewsletterUnsubscribeController(service as never, limits as never);
    expect(await controller.revoke({ token }, { ip: '192.0.2.1' } as never)).toEqual({ data: { processed: true } });
    expect(limits.enforce).toHaveBeenCalledWith({ dimension: 'newsletter-unsubscribe:ip', value: '192.0.2.1', context: 'ip' });
    expect(await controller.revoke({ token }, { ip: '   ' } as never)).toEqual({ data: { processed: true } });
    expect(limits.enforce).toHaveBeenLastCalledWith({ dimension: 'newsletter-unsubscribe:ip', value: '0.0.0.0', context: 'ip' });
    limits.enforce.mockRejectedValueOnce(new RateLimitException(30));
    await expect(controller.revoke({ token }, { ip: '192.0.2.1' } as never)).rejects.toMatchObject({ status: 429 });
    expect(service.revoke).toHaveBeenCalledTimes(2);
  });
});
