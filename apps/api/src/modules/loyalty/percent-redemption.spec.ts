import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { customerOptions, digest, percentageOptions, tierSettings, validateTerms, type Context } from './percent-redemption';
import { LoyaltyAdminController, LoyaltyCustomerController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';
import { promotionsService } from '../promotions/promotions.service';
const terms = validateTerms({ enabled: true, tiers: [{ percent: 1, points: '1' }, { percent: 10, points: '2' }],
  minimumIrr: '0', capIrr: '999', excludedVariantIds: [], stacking: 'AFTER_PROMOTIONS',
  refund: 'MANUAL_REVIEW', earnedExpiry: 'NO_AUTOMATIC_EXPIRY' });
const quote = { amount: 1000n, promotionDiscount: 101n, shippingDiscount: 100n };
const context = { customerId: 'c', cart: { id: 'basket', version: 1, items: [
  { variantId: 'sku', quantity: 1, variant: { salePrice: 10005n, product: {} } },
] }, quoteId: 'q', subtotal: 10005n, shipping: quote.amount, promotion: quote.promotionDiscount, shippingDiscount: quote.shippingDiscount } as unknown as Context;
function setup() {
  const last = vi.fn().mockResolvedValue({ version: 1, terms, digest: digest(terms) });
  const write = vi.fn().mockResolvedValue({ count: 1 });
  const tx = { loyaltyTierRevision: { findFirst: last, createMany: write }, $queryRaw: vi.fn().mockResolvedValue([{ available: '2' }]),
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'c' }) }, cart: { findUnique: vi.fn().mockResolvedValue(context.cart) },
    shippingQuote: { findFirst: vi.fn().mockResolvedValue(quote) } };
  const service = new LoyaltyService({ ...tx, $transaction: (f: (t: unknown) => unknown) => f(tx) } as never,
    { run: ({ execute }: { execute: (t: unknown) => unknown }) => execute(tx) } as never, { record: vi.fn() } as never);
  return { tx, client: tx as never, last, write, service };
}
beforeEach(() => {
  vi.stubEnv('LOYALTY_PERCENT_REDEMPTION_ENABLED', 'true');
  vi.stubEnv('PAYMENT_PROVIDER_MODE', 'live');
});
afterEach(() => vi.unstubAllEnvs());
it('validates the entire approved policy before saving', () => {
  for (const patch of [{ extra: 1 }, { enabled: 1 }, { capIrr: '0' }, { capIrr: '9223372036854775808' }, { minimumIrr: '-1' },
    { stacking: 'unknown' }, { refund: null }, { earnedExpiry: 'DELETE' }, { excludedVariantIds: null },
    { excludedVariantIds: ['a','a'] }, { excludedVariantIds: ['*'] }, { excludedVariantIds: Array(101).fill('a') },
    { tiers: [] }, { tiers: null }, { tiers: Array(11).fill({}) }, ...[null, {}, { percent: 1.5, points: '1' },
      { percent: 0, points: '1' }, { percent: 11, points: '1' }, { percent: 1, points: '0' }].map(row => ({ tiers: [row] }))]) {
    expect(() => validateTerms({ ...terms, ...patch })).toThrow();
  }
});
it('preserves historical revisions and rejects invalid dedicated caps', () => {
  expect(validateTerms(terms)).toEqual(terms);
  expect(digest(validateTerms(terms))).toBe(digest(terms));
  for (const value of [null, undefined, '', '0', '-1', '1.2', 2, '1000', '9223372036854775808']) {
    expect(() => validateTerms({ ...terms, tiers: [{ percent: 1, points: '1', capIrr: value }] })).toThrow();
  }
  expect(() => validateTerms({ ...terms, tiers: [{ percent: 1, points: '1', extra: '10' }] })).toThrow();
});
it('uses independently configured ceilings and binds the changed cap to the quote', async () => {
  const { client, last } = setup();
  const [legacy] = await percentageOptions(client, context);
  const revised = validateTerms({ ...terms, tiers: [
    { percent: 1, points: '1', capIrr: '75' }, { percent: 10, points: '2', capIrr: '350' },
  ] });
  last.mockResolvedValue({ version: 2, terms: revised, digest: digest(revised) });
  const [low, high] = await percentageOptions(client, context);
  expect(low).toMatchObject({ percent: 1, points: '1', discountIrr: '75', payableIrr: '10829' });
  expect(high).toMatchObject({ percent: 10, points: '2', discountIrr: '350', payableIrr: '10554' });
  expect(low.key).not.toBe(legacy.key);
  const fallback = validateTerms({ ...revised, tiers: [revised.tiers[0], { percent: 10, points: '2' }] });
  last.mockResolvedValue({ version: 3, terms: fallback, digest: digest(fallback) });
  expect((await percentageOptions(client, context))[1].discountIrr).toBe('999');
});
it('floors goods only, caps and binds buyer, cart, policy and exact quote', async () => {
  const { client, last, tx } = setup();
  const get = (patch: Partial<Context> = {}) => percentageOptions(client, { ...context, ...patch });
  const [low, high] = await get();
  expect(low).toMatchObject({ discountIrr: '100', payableIrr: '10804' });
  expect(high).toMatchObject({ discountIrr: '999', payableIrr: '9905' });
  for (const patch of [{ customerId: 'other' }, { quoteId: 'next' }, { cart: { ...context.cart, version: 2 } }])
    expect((await get(patch))[0].key).not.toBe(low.key);
  for (const patch of [{ enabled: false }, { stacking: 'NONE' }, { minimumIrr: '10005' }, { excludedVariantIds: ['sku'] }]) {
    const other = { ...terms, ...patch };
    last.mockResolvedValueOnce({ terms: other, digest: digest(other) });
    expect(await get()).toEqual([]);
  }
  for (const patch of [{ subtotal: 5n }, { shipping: 0n }, { subtotal: 9223372036854775807n }]) expect(await get(patch)).toEqual([]);
  for (const rows of [[], [{ available: '-2' }], [{ available: '0' }]]) {
    tx.$queryRaw.mockResolvedValueOnce(rows);
    expect(await get()).toEqual([]);
  }
  tx.$queryRaw.mockResolvedValueOnce([{ available: '1' }]);
  expect(await get()).toEqual([low]);
  last.mockResolvedValueOnce(null);
  expect(await get()).toEqual([]);
  last.mockResolvedValueOnce({ terms, digest: 'tampered' });
  await expect(tierSettings(client)).rejects.toMatchObject({ status: 409 });
});
it('accepts customer-owned current fixed quotes only and gives advisory cart prices', async () => {
  const { service, client, tx } = setup();
  const controller = new LoyaltyCustomerController(service);
  const owner = { userId: 'owner' } as never;
  expect((await controller.options(owner, 'q')).data.options).toHaveLength(2);
  expect((await controller.options(owner, '?')).data.options).toEqual([]);
  vi.spyOn(promotionsService, 'price').mockResolvedValue({ result: { totalDiscount: 0n } } as never);
  expect((await controller.options(owner)).data.options[0].payableIrr).toBe('9905');
  for (const quote of [null, { mode: 'DYNAMIC' }, { shippingDiscount: null }]) {
    tx.shippingQuote.findFirst.mockResolvedValueOnce(quote);
    expect(await customerOptions(client, 'owner', 'q')).toEqual([]);
  }
  tx.customer.findFirst.mockResolvedValueOnce(null);
  expect(await customerOptions(client, 'other')).toEqual([]);
  tx.cart.findUnique.mockResolvedValueOnce(null);
  expect(await customerOptions(client, 'owner')).toEqual([]);
  vi.stubEnv('PAYMENT_PROVIDER_MODE','sandbox');
  expect(await customerOptions(client, 'owner')).toEqual([]);
});
it('requires current revision and records approved terms through the staff service', async () => {
  const { service, write } = setup();
  const admin = new LoyaltyAdminController(service);
  expect((await admin.settings()).data.version).toBe(1);
  const approve = (expectedVersion: number) => admin.approve({ userId: 'actor' } as never, 'fixture-key', { expectedVersion, terms });
  await expect(approve(0)).rejects.toMatchObject({ status: 409 });
  await expect(approve(-0.5)).rejects.toMatchObject({ status: 400 });
  await approve(1);
  expect(write.mock.calls[0][0].data).toMatchObject({ actorId: 'actor', version: 2, terms });
  write.mockResolvedValueOnce({ count: 0 });
  await expect(approve(1)).rejects.toMatchObject({ status: 409 });
});
