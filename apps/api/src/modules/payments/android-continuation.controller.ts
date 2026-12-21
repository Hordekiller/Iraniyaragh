import { Body, Controller, Headers, Inject, Post, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { doorPaid } from '../custom-door-orders/door-pricing';
import { PAYMENT_GATEWAY_CONFIG, type PaymentGatewayConfig } from './payment-provider.port';

const MERCHANT = 'https://iraniyaragh.com';

function validPair(body: unknown): body is { orderId: string; authority: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2) return false;
  const { orderId, authority } = body as Record<string, unknown>;
  return typeof orderId === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(orderId)
    && typeof authority === 'string' && /^[A-Za-z0-9-]{1,128}$/u.test(authority);
}

// A browser has no app session. It can only present the exact pair already
// issued by authenticated initiation. Never return order data, create an
// attempt, contact the gateway, or use this endpoint as payment evidence.
@ApiExcludeController()
@Controller({ path: 'payments/zarinpal', version: '1' })
export class AndroidContinuationController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PAYMENT_GATEWAY_CONFIG) private readonly gateway: PaymentGatewayConfig,
  ) {}

  @Post('android-continuation')
  async check(
    @Headers('origin') origin: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'private, no-store');
    if (origin !== MERCHANT || contentType?.split(';')[0]?.trim() !== 'application/json'
        || this.gateway.mode !== 'live' || this.gateway.providerName !== 'zarinpal'
        || this.gateway.callbackUrl !== MERCHANT + '/api/v1/payments/zarinpal/callback'
        || !validPair(body)) {
      response.status(404).end();
      return;
    }
    try {
      const allowed = await this.canContinue(body.orderId, body.authority);
      response.status(allowed ? 204 : 404).end();
    } catch {
      // Do not leak identifiers in database exception text.
      response.status(503).end();
    }
  }

  private async canContinue(orderId: string, authority: string): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true, reservationExpiresAt: true, grandTotal: true,
        customer: { select: { status: true } },
        payments: { select: {
          id: true, status: true, amount: true, refundedAmount: true, authority: true, provider: true, gatewayEnvironment: true,
          doorAllocation: { select: { quoteId: true } },
        } },
        customDoorOrder: { select: {
          status: true, currentQuoteVersion: true, customerAcceptedQuoteVersion: true,
          quotes: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true, approved: true, total: true } },
        } },
      },
    });
    if (!order || order.customer.status !== 'ACTIVE') return false;
    const pending = order.payments.filter(p => p.status === 'PENDING');
    const payment = pending[0];
    if (pending.length !== 1 || !payment || payment.authority !== authority || payment.amount <= 0n
        || payment.provider !== 'zarinpal' || payment.gatewayEnvironment !== 'live') return false;
    // The callback identifies an attempt by authority alone. Check ambiguity
    // only after matching the issued pair, including across different orders.
    const matches = await this.prisma.payment.findMany({ where: { authority }, take: 2, select: { id: true } });
    if (matches.length !== 1 || matches[0].id !== payment.id) return false;
    const door = order.customDoorOrder;
    if (!door) {
      return !payment.doorAllocation && order.status === 'PENDING_PAYMENT' && order.reservationExpiresAt > new Date()
        && payment.amount === order.grandTotal && doorPaid(order.payments) === 0n;
    }
    const quote = door.quotes[0];
    return order.status !== 'CANCELLED' && !['DRAFT', 'PENDING_QUOTE_APPROVAL', 'CANCELLED', 'COMPLETED'].includes(door.status)
      && !!quote?.approved && payment.doorAllocation?.quoteId === quote.id
      && quote.total !== null && quote.version === door.currentQuoteVersion
      && quote.version === door.customerAcceptedQuoteVersion && quote.total - doorPaid(order.payments) === payment.amount;
  }
}
