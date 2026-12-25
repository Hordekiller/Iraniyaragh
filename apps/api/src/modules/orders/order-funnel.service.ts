import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { OrderDetail } from '@iranyaragh/contracts';
import { OrderReadService } from './order-read.service';
import { FUNNEL_POLICY, FUNNEL_TTL, digestFunnelToken, funnelOrigin, newFunnelToken } from './funnel-consent';

type Signal = 'begin_checkout' | 'purchase';
type Input = { event: Signal; consent: typeof FUNNEL_POLICY; clientId: string; sessionId: number };

export function funnelInput(body: unknown): Input | null {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 4) return null;
  const { event, consent, clientId, sessionId } = body as Partial<Input>;
  if ((event !== 'begin_checkout' && event !== 'purchase') || consent !== FUNNEL_POLICY ||
      typeof clientId !== 'string' || !/^\d{1,20}\.\d{1,20}$/.test(clientId) ||
      typeof sessionId !== 'number' || !Number.isSafeInteger(sessionId) || sessionId < 1) return null;
  return { event, consent, clientId, sessionId };
}

export function funnelConfig(env: NodeJS.ProcessEnv) {
  const id = env.GA4_FUNNEL_MEASUREMENT_ID;
  const secret = env.GA4_FUNNEL_API_SECRET;
  if (!funnelOrigin(env) || !id || !/^G-[A-Z0-9]{6,20}$/.test(id) ||
      (env.GA4_FUNNEL_STAGING_MODE === 'true' && id === 'G-ERHW21LZXZ') ||
      !secret || !/^[\w-]{12,128}$/.test(secret)) return null;
  // No caller-controlled destination, redirect or arbitrary parameter forwarding.
  const endpoint = new URL('https://www.google-analytics.com/mp/collect');
  endpoint.searchParams.set('measurement_id', id);
  endpoint.searchParams.set('api_secret', secret);
  return endpoint;
}

@Injectable()
export class OrderFunnelService {
  constructor(private readonly prisma: PrismaService, private readonly orders: OrderReadService) {}

  async grant(existing?: string): Promise<string | undefined> {
    if (existing && await this.grantActive(existing)) return undefined;
    const token = newFunnelToken();
    await this.prisma.$executeRaw`
      INSERT INTO "Ga4FunnelConsent" ("digest", "version", "expiresAt")
      VALUES (${digestFunnelToken(token)}, ${FUNNEL_POLICY}, CURRENT_TIMESTAMP + ${FUNNEL_TTL} * INTERVAL '1 millisecond')
    `;
    return token;
  }

  async revoke(digest?: string): Promise<void> {
    if (digest) await this.prisma.$executeRaw`DELETE FROM "Ga4FunnelConsent" WHERE "digest" = ${digest}`;
  }

  async consentActive(digest?: string): Promise<boolean> {
    return digest ? this.grantActive(digest) : false;
  }

  private async grantActive(digest: string) {
    const result = await this.prisma.$queryRaw<{ valid: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM "Ga4FunnelConsent"
      WHERE "digest" = ${digest} AND "version" = ${FUNNEL_POLICY} AND "expiresAt" > clock_timestamp()) AS valid
    `;
    return result[0]?.valid === true;
  }

  async record(userId: string, id: string, body: unknown, consentDigest?: string): Promise<void> {
    const destination = funnelConfig(process.env);
    if (!destination) throw new NotFoundException();
    const input = funnelInput(body);
    if (!consentDigest || !input || input.event !== 'begin_checkout' || !/^[a-z0-9_-]{16,128}$/i.test(id)) return;
    const { data: { order } } = await this.orders.getCustomerOrder(userId, id);
    if (input.event !== 'begin_checkout' || order.status !== 'PENDING_PAYMENT') return;
    // Commit the short-lived consent context before any provider request.
    // Never create a context from an already-paid receipt or refresh expiry
    // when a user retries the same checkout request.
    const staged = await this.prisma.$executeRaw`
      INSERT INTO "Ga4FunnelContext" ("orderId", "consentDigest", "clientId", "sessionId", "expiresAt")
      SELECT ${order.id}, g."digest", ${input.clientId}, ${String(input.sessionId)}, g."expiresAt"
      FROM "Ga4FunnelConsent" g
      WHERE g."digest" = ${consentDigest} AND g."version" = ${FUNNEL_POLICY} AND g."expiresAt" > clock_timestamp()
      FOR KEY SHARE OF g
      ON CONFLICT ("orderId") DO NOTHING
    `;
    if (staged === 1) await this.deliver(destination, order, input, consentDigest);
  }

  /** Observes the authoritative, existing payment outbox without altering it. */
  async sweep(): Promise<void> {
    const destination = funnelConfig(process.env);
    if (!destination) return;
    await this.prisma.$executeRaw`
      DELETE FROM "Ga4FunnelConsent" WHERE "digest" IN (
        SELECT "digest" FROM "Ga4FunnelConsent"
        WHERE "expiresAt" <= CURRENT_TIMESTAMP ORDER BY "expiresAt" LIMIT 200
      )
    `;
    const candidates = await this.prisma.$queryRaw<{
      orderId: string; userId: string; consentDigest: string; clientId: string; sessionId: string;
    }[]>`
      WITH due AS (
        SELECT c."orderId", buyer."userId" FROM "Ga4FunnelContext" c
        JOIN "Order" o ON o.id = c."orderId" AND o.status = 'PAID'
        JOIN "Customer" buyer ON buyer.id = o."customerId"
        WHERE c."expiresAt" > CURRENT_TIMESTAMP AND EXISTS (
          SELECT 1 FROM "Payment" p
          JOIN "OutboxEvent" e ON e."aggregateType" = 'payment' AND e."aggregateId" = p.id
          WHERE p."orderId" = o.id AND p.status = 'PAID' AND p.amount = o."grandTotal"
            AND e.topic = 'PAYMENT_VERIFIED' AND e."createdAt" >= c."createdAt"
        )
        ORDER BY c."expiresAt", c."orderId" LIMIT 10 FOR UPDATE OF c SKIP LOCKED
      )
      DELETE FROM "Ga4FunnelContext" c USING due
      WHERE c."orderId" = due."orderId"
      RETURNING c."orderId", due."userId", c."consentDigest", c."clientId", c."sessionId"
    `;
    let internalFailures = 0;
    for (const item of candidates) {
      try {
        const input = funnelInput({ event: 'purchase', consent: FUNNEL_POLICY, clientId: item.clientId, sessionId: Number(item.sessionId) });
        if (!input) continue;
        const { data: { order } } = await this.orders.getCustomerOrder(item.userId, item.orderId);
        // Re-check state after claiming; a refund/cancellation might have followed
        // the payment event. Emit from current verified data, never its payload.
        if (order.status !== 'PAID' || order.payment.latestStatus !== 'PAID' ||
            !order.payments.some(p => p.status === 'PAID' && p.amount.currency === order.totals.total.currency &&
              p.amount.amount === order.totals.total.amount)) continue;
        await this.deliver(destination, order, input, item.consentDigest);
      } catch {
        internalFailures++;
      }
    }
    // These failures are analytics-only; never log identities, keys or URLs.
    if (internalFailures) process.stderr.write(`GA4 dispatch suppressed after internal error: ${internalFailures} candidate(s).\n`);
  }

  private async deliver(destination: URL, order: OrderDetail, input: Input, consentDigest: string): Promise<void> {
    if (order.truncation.items || !order.items.length || order.items.length > 200 ||
        order.items.some(item => !/^[a-z0-9_-]{1,128}$/i.test(item.variantId) ||
          !Number.isSafeInteger(item.quantity) || item.quantity < 1)) return;

    const transactionId = createHash('sha256').update('iraniyaragh:ga4:order:v1:' + order.id).digest('hex');
    const key = input.event + ':' + transactionId;
    // Atomic durable claim: service restarts, callbacks and parallel tabs cannot
    // send the same event twice. Never retry uncertain transmission; a crashed
    // delivery can remain CLAIMED for operator reconciliation, not auto replay.
    const claimed = await this.prisma.$executeRaw`
      INSERT INTO "Ga4FunnelDelivery" ("key")
      SELECT ${key} FROM "Ga4FunnelConsent" g
      WHERE g."digest" = ${consentDigest} AND g."version" = ${FUNNEL_POLICY} AND g."expiresAt" > clock_timestamp()
      FOR KEY SHARE OF g
      ON CONFLICT ("key") DO NOTHING
    `;
    if (claimed !== 1) return;
    // No lock is held across network I/O. A fresh read immediately before
    // fetch suppresses revocation acknowledged after the atomic dispatch claim.
    if (!await this.grantActive(consentDigest)) {
      await this.prisma.$executeRaw`
        UPDATE "Ga4FunnelDelivery" SET "state" = 'SUPPRESSED', "completedAt" = CURRENT_TIMESTAMP WHERE "key" = ${key}
      `;
      return;
    }
    let result = 'UNCONFIRMED';
    try {
      const response = await fetch(destination, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(2500),
        body: JSON.stringify({
          client_id: input.clientId,
          events: [{ name: input.event, params: {
            session_id: input.sessionId,
            engagement_time_msec: 1,
            items: order.items.map(item => ({ item_id: item.variantId, quantity: item.quantity })),
            ...(input.event === 'purchase' ? { transaction_id: transactionId } : {}),
          } }],
        }),
      });
      if (response.ok) result = 'ACCEPTED_TRANSPORT';
    } catch {
      // Do not expose the caller's identifiers, the provider body, or its URL
      // (the API secret is a query parameter in the official protocol).
    }
    await this.prisma.$executeRaw`
      UPDATE "Ga4FunnelDelivery" SET "state" = ${result}, "completedAt" = CURRENT_TIMESTAMP
      WHERE "key" = ${key}
    `;
  }
}
