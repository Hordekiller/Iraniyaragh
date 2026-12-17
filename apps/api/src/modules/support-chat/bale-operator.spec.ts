import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication, Module, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from '../../common/all-exceptions.filter';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { REDIS_CLIENT } from '../redis/redis.client';
import { parsePanelConfig, verifyBaleLaunch } from './bale-operator-init';
import { BaleOperatorController } from './bale-operator.controller';
import { BaleOperatorGuard } from './bale-operator.guard';
import { BaleOperatorOrdersService } from './bale-operator-orders.service';

const now = Date.now();
const notBefore = new Date(now - 3600_000).toISOString();
const key = createHmac('sha256', 'WebAppData').update(randomBytes(32)).digest();
const privateConfig = {
  botUsername: 'Iraniyaragh_bot', verificationKeyHex: key.toString('hex'),
  operators: [{ senderId: '101', chatId: '111' }, { senderId: '202', chatId: '222' }],
};
const config = parsePanelConfig(privateConfig, notBefore, now)!;
function proof(id = 101, extra: Record<string, string> = {}) {
  const values: Record<string, string> = { user: JSON.stringify({ first_name: 'آزمون + یک', id }),
    auth_date: String(Math.floor(now / 1000)), query_id: randomUUID(), ...extra };
  const signed = Object.keys(values).sort().map(k => k + '=' + values[k]).join('\n');
  const hash = createHmac('sha256', key).update(signed).digest('hex');
  return new URLSearchParams({ ...values, hash }).toString();
}

it('authenticates exactly two distinct sender IDs and a fresh, canonical signature', () => {
  for (const [id, slot] of [[101, 1], [202, 2]]) {
    const raw = proof(id, { chat_type: 'sender', chat_instance: 'private-test-instance' });
    expect(verifyBaleLaunch({ initData: raw }, config, now)?.slot).toBe(slot);
    expect(verifyBaleLaunch({ initData: raw.split('&').reverse().join('&') }, config, now)?.slot).toBe(slot);
  }
  expect(verifyBaleLaunch({ initData: proof(111) }, config, now)).toBeNull(); // chat ID is not a user identity
  expect(verifyBaleLaunch({ initData: proof(301) }, config, now)).toBeNull();
  expect(parsePanelConfig({ ...privateConfig, token: 'not-allowed' }, notBefore, now)).toBeNull();
  expect(parsePanelConfig({ ...privateConfig, operators: privateConfig.operators.slice(1) }, notBefore, now)).toBeNull();
  expect(parsePanelConfig({ ...privateConfig, operators: privateConfig.operators.map(() => privateConfig.operators[0]) }, notBefore, now)).toBeNull();
  expect(parsePanelConfig({ ...privateConfig, verificationKeyHex: '0'.repeat(64) }, notBefore, now)).toBeNull();
  expect(parsePanelConfig(privateConfig, 'invalid', now)).toBeNull();
  expect(parsePanelConfig(privateConfig, new Date(now + 1000).toISOString(), now)).toBeNull();
});

it('matches a golden launch proof with ASCII key order and exact form decoding', () => {
  const at = 1_800_000_000_000;
  const verifier = parsePanelConfig({
    ...privateConfig,
    verificationKeyHex: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  }, new Date(at - 60_000).toISOString(), at)!;
  // Fixed fixture: key order 0key, Z, _key, auth_date, query_id, user, z9.
  // Independently computed digest; no use of either implementation to sign it.
  const hash = '3fe071828a172367f121e3017790ef9e5b349693e11faf678f996e3fdb9c8b9a';
  const user = encodeURIComponent('{"id":101,"first_name":"نام + نمونه"}');
  const raw = 'z9=%2B&_key=with+space&query_id=golden%2B+proof&user=' + user +
    '&Z=capital%2Bplus&auth_date=1800000000&0key=zero&hash=' + hash;
  expect(verifyBaleLaunch({ initData: raw }, verifier, at)?.slot).toBe(1);
  expect(verifyBaleLaunch({ initData: raw.split('&').reverse().join('&') }, verifier, at)?.slot).toBe(1);
  expect(verifyBaleLaunch({ initData: raw.replace('with+space', 'with%20space') }, verifier, at)?.slot).toBe(1);
  expect(verifyBaleLaunch({ initData: raw.replace('z9=%2B', 'z9=+') }, verifier, at)).toBeNull();
});

it('preserves signatures from the previous canonical form across key and value cases', () => {
  const examples: Record<string, string>[] = [
    { A: 'uppercase', a: 'lowercase', _a: '_first', '1': 'numeric key' },
    { A0: 'one+two', a0: 'one two', z: 'آزمون', '_0': '%2B' },
    { s: '  three   spaces  ', x_y: 'x+y+z', '2A': '=', X_: 'a&b' },
  ];
  for (const extra of examples) {
    // proof() uses the prior default sort and URLSearchParams serialization.
    const raw = proof(101, extra);
    expect(verifyBaleLaunch({ initData: raw }, config, now)?.slot).toBe(1);
    expect(verifyBaleLaunch({ initData: raw.split('&').reverse().join('&') }, config, now)?.slot).toBe(1);
  }
});

it('rejects unauthenticated, ambiguous, malformed, stale, future and other chat launches', () => {
  const good = proof();
  const invalid = [
    null, {}, { initDataUnsafe: { user: { id: 101 } } }, { initData: good, slot: 2 },
    ...[good + '&%75ser=duplicate', good.replace('101', '202'), good + '&unknown=%ZZ',
      good + '&bad=%0A', good.slice(0, -1), 'x'.repeat(8193), proof(101, { query_id: '' }),
      proof(101, { user: 'invalid' }), proof(101, { user: '{"id":"101","first_name":"test"}' }),
      proof(101, { chat_type: 'group' }), proof(101, { chat_type: 'private' }), proof(101, { chat_type: 'channel' }),
    ].map(initData => ({ initData })),
  ];
  for (const body of invalid) expect(verifyBaleLaunch(body, config, now)).toBeNull();
  expect(verifyBaleLaunch({ initData: good }, config, now + 121_000)).toBeNull();
  expect(verifyBaleLaunch({ initData: good }, config, now - 16_000)).toBeNull();
});

const redisFixture = () => {
  const store = new Map<string, string>();
  return { eval: vi.fn(async (_: string, keys: number, ...args: string[]) => {
    if (keys === 1) return 1;
    if (keys === 2) {
      if (store.has(args[0])) return 0;
      store.set(args[0], '1');
      store.set(args[1], args[2]);
      return 1;
    }
    const index = args.slice(0, 2).findIndex(slot => store.get(slot) === args[4]);
    if (index >= 0 && args[5] === 'logout') store.delete(args[index]);
    return index + 1;
  }) };
};
const db = {
  $queryRaw: vi.fn(), $transaction: vi.fn(), order: { findUnique: vi.fn() },
};
const audit = { record: vi.fn() };
const origin = 'https://iraniyaragh.com';
const template = { id: 'order-1', number: 'TEST-1', status: 'PAID', paidAt: new Date(now),
  shippingMethod: 'delivery', shippingMethodTitle: 'ارسال', fulfillmentStatus: 'SHIPPED',
  grandTotal: 9007199254740993n, itemCount: 1n, refundedAmount: 0n };
const snapshot = {
  subtotal: template.grandTotal, discount: 10n, shipping: 10n,
  addressSnapshot: { recipient: 'گیرنده', mobile: 'delivery-contact', provinceCode: 'test',
    city: 'شهر', address: 'نشانی', postalCode: 'postal-fixture', extra: 'forbidden' },
  customer: { firstName: 'نام', lastName: 'مشتری', mobile: 'customer-contact' },
  shipment: { trackingCode: 'T-1', carrier: 'آزمایشی', dispatchedAt: new Date(now) },
  invoiceDocument: { number: 'B-1', publication: { isPublished: true } },
  items: [{ productTitle: 'کالا', variantTitle: 'سفید', sku: 'A', quantity: 1,
    unitPrice: template.grandTotal, total: template.grandTotal, extra: 'forbidden' }],
  authority: 'forbidden', referenceId: 'forbidden', staffNote: 'forbidden',
};

describe('Bale API over loopback HTTP only', () => {
  let app: INestApplication;
  let dir: string;
  let file: string;
  let base: string;
  let redis: Redis | undefined;
  const fixture = redisFixture();
  // The standalone owner-window smoke uses its own Vitest config.
  // Each test must prove its own database calls regardless of config defaults.
  beforeEach(() => vi.clearAllMocks());
  const request = (path: string, token?: string, init?: string, options: Record<string, string> = {}) =>
    fetch(base + path, { method: init ? 'POST' : path === '/session' ? 'DELETE' : 'GET',
      headers: { origin, 'user-agent': 'bale-synthetic', ...(init && { 'content-type': 'application/json' }),
        ...(token && { authorization: 'Bearer ' + token }), ...options },
      ...(init && { body: JSON.stringify({ initData: init }) }) });
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'iy-bale-panel-auth-'));
    file = join(dir, 'panel.json');
    await writeFile(file, JSON.stringify(privateConfig), { mode: 0o600 });
    const socket = process.env.IY_BALE_PANEL_TEST_REDIS_SOCKET;
    if (socket) {
      if (!/^\/tmp\/iy-panel-test\.[a-zA-Z0-9]+\/redis.sock$/u.test(socket)) throw new Error('Disposable Unix socket only.');
      redis = new Redis({ path: socket, keyPrefix: randomUUID() + ':', maxRetriesPerRequest: 0 });
    }
    @Module({
      controllers: [BaleOperatorController],
      providers: [BaleOperatorGuard, BaleOperatorOrdersService,
        { provide: PrismaService, useValue: db }, { provide: AuditLogService, useValue: audit },
        { provide: REDIS_CLIENT, useValue: redis ?? fixture }],
    })
    class PanelTest {}
    app = await NestFactory.create(PanelTest, { logger: false, abortOnError: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/api/v1/bale/operator';
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PUBLIC_WEB_ORIGIN', origin);
    vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
    vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED', 'true');
    vi.stubEnv('SUPPORT_CHAT_BALE_OPERATOR_COORDINATION', 'true');
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING', 'false');
    vi.stubEnv('SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED', 'false');
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_ENABLED', 'true');
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_CUTOVER', notBefore);
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_SECRET_FILE', file);
    db.$transaction.mockImplementation(fn => fn(db));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    redis?.disconnect();
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('does not echo malformed JSON launch material via the Nest parser envelope', async () => {
    const response = await fetch(base + '/session', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: '{"initData":secretFragment}',
    });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('secretFragment');
  });

  it('rejects uncommissioned, unpaired, cross-origin and wrong-permission calls before reading orders', async () => {
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_ENABLED', 'false');
    expect((await request('/session', undefined, proof())).status).toBe(404);
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_ENABLED', 'true');
    for (const flag of ['SUPPORT_CHAT_CONTACT_REQUIRED', 'SUPPORT_CHAT_BALE_OPERATOR_COORDINATION']) {
      vi.stubEnv(flag, 'false');
      expect((await request('/session', undefined, proof())).status).toBe(404);
      vi.stubEnv(flag, 'true');
    }
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'true');
    expect((await request('/session', undefined, proof())).status).toBe(404);
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
    await chmod(file, 0o640);
    expect((await request('/session', undefined, proof())).status).toBe(404);
    await chmod(file, 0o600);
    expect((await request('/session', undefined, proof(), { origin: 'https://example.invalid' })).status).toBe(403);
    expect((await request('/session', undefined, proof(303))).status).toBe(401);
    expect((await request('/orders')).status).toBe(401);
    expect((await request('/orders/order-1', 'generic-staff-jwt')).status).toBe(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('admits one simultaneous launch, scopes each slot, binds UA, rotates and revokes', async () => {
    const raw = proof();
    const results = await Promise.all([request('/session', undefined, raw),
      request('/session', undefined, raw.split('&').reverse().join('&'))]);
    expect(results.map(r => r.status).sort()).toEqual([200, 401]);
    for (const result of results) {
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(result.headers.get('set-cookie')).toBeNull();
    }
    const { data } = await results.find(r => r.ok)!.json();
    expect(Object.keys(data).sort()).toEqual(['expiresAt', 'slot', 'token']);
    expect(data.slot).toBe(1);
    expect(data.token).toMatch(/^[a-zA-Z0-9_-]{43}$/u);
    expect((await request('/orders', data.token, undefined, { 'user-agent': 'different' })).status).toBe(401);
    const second = (await (await request('/session', undefined, proof(202))).json()).data;
    expect(second.slot).toBe(2);
    db.$queryRaw.mockResolvedValue([]);
    expect((await request('/orders', data.token)).status).toBe(200);
    expect((await request('/session', undefined, proof())).status).toBe(200);
    expect((await request('/orders', data.token)).status).toBe(401);
    expect((await request('/orders', second.token)).status).toBe(200);
    expect((await request('/session', second.token)).status).toBe(204);
    expect((await request('/orders', second.token)).status).toBe(401);
    expect(JSON.stringify([audit.record.mock.calls, fixture.eval.mock.calls])).not.toContain(data.token);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('senderId');
  });

  it('projects only a paged summary, verifies each detail, preserves exact IRR and omits pickup addresses', async () => {
    const { token } = (await (await request('/session', undefined, proof())).json()).data;
    db.$queryRaw.mockResolvedValue(Array.from({ length: 21 }, (_, i) => ({ ...template, id: 'order-' + i })));
    expect((await request('/orders?page=0', token)).status).toBe(400);
    expect((await request('/orders?page=1&page=2', token)).status).toBe(400);
    const { data } = await (await request('/orders?page=1', token)).json();
    expect(data.items).toHaveLength(20);
    expect(data.hasMore).toBe(true);
    expect(data.items[0].grandTotalIrr).toBe('9007199254740993');
    expect(data.items[0]).not.toHaveProperty('customer');
    expect(data.items[0]).not.toHaveProperty('recipient');
    db.$queryRaw.mockResolvedValue([]);
    expect((await request('/orders/order-1', token)).status).toBe(404);
    expect(db.order.findUnique).not.toHaveBeenCalled();
    db.$queryRaw.mockResolvedValue([template]);
    db.order.findUnique.mockResolvedValue(snapshot);
    const detail = await (await request('/orders/order-1', token)).json();
    expect(detail.data).toMatchObject({ customer: { name: 'نام مشتری', phone: 'customer-contact' },
      recipient: { name: 'گیرنده', phone: 'delivery-contact', address: 'test، شهر، نشانی' },
      trackingCode: 'T-1', invoiceNumber: 'B-1', invoicePublished: true,
      items: [{ variant: 'سفید', unitPriceIrr: '9007199254740993' }] });
    expect(JSON.stringify(detail)).not.toContain('forbidden');
    db.$queryRaw.mockResolvedValue([{ ...template, shippingMethod: 'PICKUP' }]);
    const pickup = await (await request('/orders/order-1', token)).json();
    expect(pickup.data).toMatchObject({ recipient: { address: null, postalCode: null }, carrier: null, trackingCode: null });
    expect(JSON.stringify(pickup)).not.toContain('postal-fixture');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('delivery-contact');
  });

  it('revokes access immediately when the paired configuration changes', async () => {
    const { token } = (await (await request('/session', undefined, proof())).json()).data;
    await writeFile(file, JSON.stringify({ ...privateConfig, operators: [...privateConfig.operators].reverse() }));
    expect((await request('/orders', token)).status).toBe(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    await writeFile(file, JSON.stringify(privateConfig));
  });

  it('fails closed when the session store cannot enforce its limits', async () => {
    if (redis) await redis.quit();
    else fixture.eval.mockRejectedValueOnce(new Error('private connection diagnostic'));
    const res = await request('/session', undefined, proof());
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('diagnostic');
  });
});
