import type { ShippingQuote } from '@prisma/client';
import { expect, it } from 'vitest';
import { isShippingQuoteV2 } from '../../../../../packages/contracts/src/shipping-quote-v2';
import { projectCommissionedDynamicShippingQuote, SHIPPING_NOTICE_APPROVAL_SHA256 } from './dynamic-shipping-notice';

const enabled = {
  SHIPPING_V2_DYNAMIC_ENABLED: 'true',
  SHIPPING_V2_NOTICE_EVIDENCE_ENABLED: 'true',
  SHIPPING_V2_NOTICE_APPROVAL_SHA256: SHIPPING_NOTICE_APPROVAL_SHA256,
};
const quote: ShippingQuote = {
  id: 'synthetic-quote', customerId: 'synthetic-customer', cartId: 'synthetic-cart', cartVersion: 1,
  shippingMethodId: 'synthetic-method', methodCode: 'synthetic-carrier', methodTitle: 'روش آزمایشی',
  addressHash: 'a'.repeat(64), subtotal: 4000n, amount: 2500n, promotionDiscount: 500n, shippingDiscount: 200n,
  pricePolicyRevision: 'price-v1', policyRevision: 'tariff-v1', createdAt: new Date('2026-12-25T00:00:00.000Z'),
  expiresAt: new Date('2026-12-25T00:15:00.000Z'), consumedAt: null, orderId: null, mode: 'DYNAMIC',
};
const subtotal = { amount: '4000', currency: 'IRR' };

it('requires both disabled-by-default flags and exact approved policy digest', () => {
  for (const config of [{}, { ...enabled, SHIPPING_V2_DYNAMIC_ENABLED: 'false' },
    { ...enabled, SHIPPING_V2_NOTICE_EVIDENCE_ENABLED: 'false' },
    { ...enabled, SHIPPING_V2_NOTICE_APPROVAL_SHA256: 'a'.repeat(64) }]) {
    expect(() => projectCommissionedDynamicShippingQuote(quote, config)).toThrow();
  }
});

it('returns a versioned exact-rial quote consistent with the shared V2 contract', () => {
  const projected = projectCommissionedDynamicShippingQuote(quote, enabled);
  expect(projected).toMatchObject({ customerCommitment: 'STANDARD', pricingMode: 'ESTIMATED',
    shippingDiscount: { amount: '200' }, itemDiscount: { amount: '300' }, netShippingAmount: { amount: '2300' },
    payableAmount: { amount: '6000' }, notice: { purpose: 'QUOTE_NOTICE_ONLY', ackRequired: true } });
  expect(isShippingQuoteV2(projected, subtotal)).toBe(true);
  expect(projected.notice.body).toContain('برآورد اولیه');
  expect(projectCommissionedDynamicShippingQuote(quote, enabled)).toEqual(projected);
});

it('preserves free-shipping customer commitment, including an estimated carrier cost', () => {
  const free = projectCommissionedDynamicShippingQuote({ ...quote, promotionDiscount: 2500n, shippingDiscount: 2500n }, enabled);
  expect(isShippingQuoteV2(free, subtotal)).toBe(true);
  expect(free).toMatchObject({ customerCommitment: 'FREE_GUARANTEED', amount: { amount: '2500' },
    netShippingAmount: { amount: '0' }, payableAmount: { amount: '4000' } });
  expect(free.notice.body).toContain('مبلغ اضافی از شما دریافت نخواهد شد');
  expect(free.notice.policySha256).not.toBe(projectCommissionedDynamicShippingQuote(quote, enabled).notice.policySha256);
});

it.each([
  { mode: 'FIXED' as const }, { shippingDiscount: null }, { amount: 0n },
  { shippingDiscount: -1n }, { shippingDiscount: 2501n }, { promotionDiscount: 100n },
  { promotionDiscount: 5000n }, { amount: 9223372036854775807n }, { subtotal: -1n },
  { methodCode: 'bad_method' }, { methodTitle: 'not trimmed ' },
  { policyRevision: 'wrong revision' }, { cartVersion: 0 },
])('rejects invalid or fixed server snapshot %#', changes => {
  expect(() => projectCommissionedDynamicShippingQuote({ ...quote, ...changes }, enabled)).toThrow();
});
