import { Module, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { AndroidContinuationController } from './android-continuation.controller';
import { PAYMENT_GATEWAY_CONFIG, type PaymentGatewayConfig } from './payment-provider.port';

const origin = 'https://iraniyaragh.com';
const pair = { orderId: 'test-order_1', authority: 'A-fixture-only' };
const config: PaymentGatewayConfig = {
  mode: 'live', providerName: 'zarinpal', callbackUrl: origin + '/api/v1/payments/zarinpal/callback', timeoutMs: 100,
};
const payment = {
  id: 'pay-1', doorAllocation: null, status: 'PENDING', provider: 'zarinpal', amount: 20000n, refundedAmount: 0n,
  authority: pair.authority, gatewayEnvironment: 'live',
};
const order = {
  status: 'PENDING_PAYMENT', grandTotal: 20000n, reservationExpiresAt: new Date('2099-01-01'),
  payments: [payment], customer: { status: 'ACTIVE' }, customDoorOrder: null,
};
const door = {
  status: 'IN_PRODUCTION', currentQuoteVersion: 2, customerAcceptedQuoteVersion: 2,
  quotes: [{ id: 'quote-2', version: 2, approved: true, total: 30000n }],
};
const balance = { ...order, customDoorOrder: door, payments: [
  { ...payment, doorAllocation: { quoteId: 'quote-2' } },
  { ...payment, id: 'paid', authority: 'A-previous', status: 'PAID', amount: 10000n },
] };
const findUnique = vi.fn();
const findMany = vi.fn();
const db = { order: { findUnique }, payment: { findMany } };

async function check(body: unknown = pair, override: Partial<PaymentGatewayConfig> = {}, from = origin, type = 'application/json') {
  const controller = new AndroidContinuationController(db as unknown as PrismaService, { ...config, ...override });
  const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn() };
  await controller.check(from, type, body, response as unknown as Response);
  expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  expect(response.end).toHaveBeenCalledWith();
  return response.status.mock.calls[0][0];
}

describe('Android continuation of an already-issued payment', () => {
  beforeEach(() => {
    findUnique.mockReset().mockResolvedValue(order);
    findMany.mockReset().mockResolvedValue([{ id: payment.id }]);
  });

  it('does not disclose identifiers or accept a mismatched pair over HTTP', async () => {
    @Module({
      controllers: [AndroidContinuationController],
      providers: [
        { provide: PrismaService, useValue: db },
        { provide: PAYMENT_GATEWAY_CONFIG, useValue: config },
      ],
    })
    class Harness {}
    const app = await NestFactory.create(Harness, { logger: false });
    try {
      app.enableVersioning({ type: VersioningType.URI });
      app.setGlobalPrefix('api');
      await app.listen(0, '127.0.0.1');
      const url = await app.getUrl() + '/api/v1/payments/zarinpal/android-continuation';
      for (const [body, status] of [[pair, 204], [{ ...pair, authority: 'other' }, 404], [pair, 204]] as const) {
        const response = await fetch(url, { method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        expect(response.status).toBe(status);
        expect(response.headers.get('cache-control')).toContain('no-store');
        expect(response.headers.get('location')).toBeNull();
        expect(await response.text()).toBe('');
      }
      expect(findUnique).toHaveBeenCalledTimes(3);
      expect(findMany).toHaveBeenCalledTimes(2);
      expect(findMany).toHaveBeenCalledWith({ where: { authority: pair.authority }, take: 2, select: { id: true } });
      expect(findUnique.mock.calls[0][0].where).toEqual({ id: pair.orderId });
      expect(JSON.stringify(findUnique.mock.calls)).not.toContain(pair.authority);
    } finally { await app.close(); }
  });

  it('rejects unsolicited navigation, unsupported mode, wrong callback, and malformed values before querying', async () => {
    for (const body of [null, [], {}, { ...pair, url: origin }, { ...pair, status: 'OK' }, { ...pair, orderId: 5 },
      ...['', '../x', 'x%2Fy', 'a&b', 'a#b', 'x\n', 'a'.repeat(129)].flatMap(value =>
        [{ ...pair, orderId: value }, { ...pair, authority: value }])])
      expect(await check(body)).toBe(404);
    for (const source of ['', origin + '.invalid', 'null', 'http://iraniyaragh.com'])
      expect(await check(pair, {}, source)).toBe(404);
    expect(await check(pair, {}, origin, 'text/plain')).toBe(404);
    expect(await check(pair, { mode: 'sandbox' })).toBe(404);
    expect(await check(pair, { mode: 'disabled' })).toBe(404);
    expect(await check(pair, { callbackUrl: origin + '/other' })).toBe(404);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('fails closed on expired, duplicate, stale, missing or settled attempts and database faults', async () => {
    for (const row of [null, { ...order, status: 'CANCELLED' }, { ...order, customer: { status: 'BLOCKED' } },
      { ...order, grandTotal: 10n }, { ...order, reservationExpiresAt: new Date(0) },
      { ...order, payments: [] }, { ...order, payments: [payment, payment] },
      { ...order, payments: [payment, { ...payment, status: 'PAID' }] },
      ...[{ status: 'FAILED' }, { status: 'PAID' }, { gatewayEnvironment: 'sandbox' }, { authority: null },
        { amount: 0n }, { provider: 'other' }].map(p => ({ ...order, payments: [{ ...payment, ...p }] }))]) {
      findUnique.mockResolvedValueOnce(row);
      expect(await check()).toBe(404);
    }
    findUnique.mockRejectedValueOnce(new Error('fixture'));
    expect(await check()).toBe(503);
  });

  it('rejects ambiguous, missing or replaced authorities and mismatched quote allocations', async () => {
    for (const rows of [[], [{ id: 'other' }], [{ id: payment.id }, { id: 'other' }]]) {
      findMany.mockResolvedValueOnce(rows);
      expect(await check()).toBe(404);
    }
    for (const doorAllocation of [null, { quoteId: 'older' }]) {
      findUnique.mockResolvedValueOnce({ ...balance, payments: [{ ...payment, doorAllocation }, balance.payments[1]] });
      expect(await check()).toBe(404);
    }
    findUnique.mockResolvedValueOnce({ ...order, payments: [balance.payments[0]] });
    expect(await check()).toBe(404);
    findMany.mockRejectedValueOnce(new Error('fixture'));
    expect(await check()).toBe(503);
  });

  it('requires an active accepted door quote and the exact outstanding balance', async () => {
    findUnique.mockResolvedValueOnce(balance);
    expect(await check()).toBe(204);
    for (const update of [{ currentQuoteVersion: 3 }, { customerAcceptedQuoteVersion: 1 }, { status: 'CANCELLED' },
      { status: 'COMPLETED' }, { quotes: [] }, { quotes: [{ ...door.quotes[0], approved: false }] },
      { quotes: [{ ...door.quotes[0], total: 42000n }] }]) {
      findUnique.mockResolvedValueOnce({ ...balance, customDoorOrder: { ...door, ...update } });
      expect(await check()).toBe(404);
    }
  });
});
