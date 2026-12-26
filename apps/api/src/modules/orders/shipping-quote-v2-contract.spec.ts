import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  isShippingQuoteV2, isShippingNoticeAcknowledgementV2, matchesShippingNoticeAcknowledgementV2,
  parseCheckoutPreviewRequestV2, parseCheckoutRequestV2, type ShippingQuoteV2,
} from '../../../../../packages/contracts/src/shipping-quote-v2';
import { CheckoutAddressDto } from './checkout.dto';
import { normalizeCheckoutAddress } from './checkout-address';

// Existing boundary used unchanged; the proposed parser provides only the strict V2 wrapper.
function normalize(raw: unknown) {
  const dto = plainToInstance(CheckoutAddressDto, raw);
  if (validateSync(dto as object, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true }).length) return null;
  return normalizeCheckoutAddress(dto as CheckoutAddressDto);
}
const address = {
  provinceCode: 'P', city: 'Fixture', address: 'Fixture', postalCode: '۱۲۳۴۵۶۷۸۹۰',
  recipient: 'Fixture', mobile: '۰۹۱۲۱۲۳۴۵۶۷',
  destination: { version: 1, provinceId: 'p', cityId: 'c' },
};
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 };
const acknowledgement = { policyRevision: 'fixture-only', policySha256: 'a'.repeat(64), purpose: 'QUOTE_NOTICE_ONLY', accepted: true } as const;
const preview = { address, capability };
const submit = { address, shippingQuoteId: 'quote-1', salesSource: 'ANDROID_APP', quoteContractVersion: 2, noticeAcknowledgement: acknowledgement };
const money = (amount: string) => ({ amount, currency: 'IRR' as const });
const subtotal = money('1000');
// Synthetic fields exercise syntax only. No real notice, tariff, or policy approval.
const quote: ShippingQuoteV2 = {
  quoteId: 'quote-1', title: 'fixture', method: 'post', amount: money('200'),
  promotionDiscount: money('150'), shippingDiscount: money('50'), itemDiscount: money('100'),
  netShippingAmount: money('150'), payableAmount: money('1050'), tradeItemDiscount: money('30'),
  policyRevision: 'fixture-method', pricePolicyRevision: 'catalog-sale-price-v1', cartVersion: 1,
  expiresAt: '2026-01-01T00:00:00.000Z', contractVersion: 2, pricingMode: 'ESTIMATED', customerCommitment: 'STANDARD',
  notice: { policyRevision: acknowledgement.policyRevision, policySha256: acknowledgement.policySha256, purpose: acknowledgement.purpose,
    locale: 'fa-IR', title: 'fixture', body: 'fixture', ackRequired: true },
};
describe('inactive V2 quote contract candidate', () => {
  it('accepts only explicit supported capability and retains existing address normalization', () => {
    expect(parseCheckoutPreviewRequestV2(preview, normalize)).toEqual({ address: {
      ...address, postalCode: '1234567890', mobile: '+989121234567',
    }, capability });
    for (const bad of [null, {}, { address }, { ...preview, capability: { ...capability, quoteContractVersion: 1 } },
      { ...preview, capability: { ...capability, noticeFormatVersion: 2 } }, { ...preview, capability: { ...capability, noticeFormatVersion: '1' } },
      { ...preview, capability: { ...capability, extra: true } }, { ...preview, totals: money('1') },
      { ...preview, address: { ...address, destination: undefined } },
      { ...preview, address: { ...address, destination: { ...address.destination, id: 'foreign' } } },
      { ...preview, address: { ...address, mobile: 'invalid' } },
      { ...preview, address: { ...address, postalCode: '0000000000' } },
      { ...preview, address: { ...address, extra: 1 } },
      { ...preview, address: { ...address, city: 3 } },
      JSON.parse(JSON.stringify(preview).replace('"capability":{','"capability":{"__proto__":{},')),
    ]) expect(parseCheckoutPreviewRequestV2(bad, normalize)).toBeNull();
    expect(parseCheckoutPreviewRequestV2(preview, () => { throw new Error('address rejected'); })).toBeNull();
  });
  it('canonical request accepts notice acknowledgement solely at quote scope', () => {
    expect(parseCheckoutRequestV2(submit, normalize)).toEqual({ ...submit, address: { ...address, postalCode: '1234567890', mobile: '+989121234567' } });
    const without = { address, shippingQuoteId: submit.shippingQuoteId, salesSource: submit.salesSource, quoteContractVersion: submit.quoteContractVersion };
    expect(parseCheckoutRequestV2(without, normalize)).not.toBeNull(); // a fixed quote may not require acknowledgement; server checks mode
    for (const bad of [null, {}, { ...submit, quoteContractVersion: 1 }, { ...submit, shippingQuoteId: 'x'.repeat(129) },
      { ...submit, quoteContractVersion: '2' }, { ...submit, salesSource: 'UNKNOWN' }, { ...submit, payableAmount: money('2') },
      { ...submit, noticeAcknowledgement: null }, { ...submit, noticeAcknowledgement: undefined },
      { ...submit, noticeAcknowledgement: { ...acknowledgement, accepted: false } },
      { ...submit, noticeAcknowledgement: { ...acknowledgement, purpose: 'EXTRA_FEE_CONSENT' } },
      { ...submit, noticeAcknowledgement: { ...acknowledgement, futureFeeAuthorized: true } },
      { ...submit, noticeAcknowledgement: { ...acknowledgement, policySha256: 'z'.repeat(64) } },
      { ...submit, noticeAcknowledgement: { ...acknowledgement, policyRevision: 'bad revision' } },
      { ...submit, noticeAcknowledgement: [] },
    ]) expect(parseCheckoutRequestV2(bad, normalize)).toBeNull();
  });
  it('validates server-provided exact totals and discounts without deriving a replacement total', () => {
    expect(isShippingQuoteV2(quote, subtotal)).toBe(true);
    for (const bad of [
      { ...quote, amount: money('201') }, { ...quote, promotionDiscount: money('100') }, { ...quote, shippingDiscount: money('201') },
      { ...quote, itemDiscount: money('1001') }, { ...quote, netShippingAmount: money('0') }, { ...quote, payableAmount: money('1000') },
      { ...quote, tradeItemDiscount: money('101') }, { ...quote, itemDiscount: undefined }, { ...quote, amount: null },
      { ...quote, amount: { amount: '200', currency: 'IRT' } }, { ...quote, amount: { amount: 200, currency: 'IRR' } },
      { ...quote, amount: money('0200') }, { ...quote, amount: money('+200') }, { ...quote, amount: money('-200') },
      { ...quote, amount: money('200.00') }, { ...quote, amount: money('200\n') }, { ...quote, amount: money('۲۰۰') },
      { ...quote, amount: money('9223372036854775808') },
      { ...quote, amount: { ...quote.amount, extra: 1 } },
      { ...quote, contractVersion: 1 }, { ...quote, pricingMode: 'OTHER' },
      { ...quote, customerCommitment: 'OTHER' }, { ...quote, notice: { ...quote.notice, purpose: 'CHARGE_LATER' } },
      { ...quote, notice: { ...quote.notice, policySha256: 'a'.repeat(63) } },
      { ...quote, expiresAt: '2026-01-01T00:00:00Z' }, { ...quote, expiresAt: '2026-02-31T00:00:00.000Z' },
      { ...quote, cartVersion: Number.MAX_SAFE_INTEGER + 1 },
    ]) expect(isShippingQuoteV2(bad, subtotal)).toBe(false);
    expect(isShippingQuoteV2(quote, money('999'))).toBe(false);
    expect(isShippingQuoteV2(quote, { amount: '1000', currency: 'IRT' })).toBe(false);
    expect(isShippingQuoteV2({ ...quote, amount: money('0'), promotionDiscount: money('0'), shippingDiscount: money('0'),
      itemDiscount: money('0'), tradeItemDiscount: money('0'), netShippingAmount: money('0'), payableAmount: money('9223372036854775807'),
      pricingMode: 'FIXED', customerCommitment: 'FREE_GUARANTEED' }, money('9223372036854775807'))).toBe(true);
  });
  it('explicit policy axes distinguish pickup, fixed, estimated and guaranteed free', () => {
    const fixed = { ...quote, pricingMode: 'FIXED', notice: { ...quote.notice, ackRequired: false } };
    expect(isShippingQuoteV2(fixed, subtotal)).toBe(true);
    expect(isShippingQuoteV2({ ...quote, notice: { ...quote.notice, ackRequired: false } }, subtotal)).toBe(false);
    const free = { ...quote, shippingDiscount: money('200'), promotionDiscount: money('300'), netShippingAmount: money('0'),
      payableAmount: money('900'), customerCommitment: 'FREE_GUARANTEED' };
    expect(isShippingQuoteV2(free, subtotal)).toBe(true);
    expect(isShippingQuoteV2({ ...free, customerCommitment: 'STANDARD' }, subtotal)).toBe(false);
    expect(isShippingQuoteV2({ ...free, notice: { ...quote.notice, ackRequired: false } }, subtotal)).toBe(false);
    expect(isShippingQuoteV2({ ...quote, customerCommitment: 'FREE_GUARANTEED' }, subtotal)).toBe(false);
    const pickup = { ...quote, amount: money('0'), shippingDiscount: money('0'), promotionDiscount: money('100'),
      netShippingAmount: money('0'), payableAmount: money('900'), pricingMode: 'PICKUP', customerCommitment: 'NO_SHIPMENT' };
    expect(isShippingQuoteV2(pickup, subtotal)).toBe(true);
    expect(isShippingQuoteV2({ ...pickup, pricingMode: 'FIXED' }, subtotal)).toBe(false);
    expect(isShippingQuoteV2({ ...pickup, amount: money('50'), promotionDiscount: money('150'), shippingDiscount: money('50') }, subtotal)).toBe(false);
  });
  it('requires exact matching immutable notice revision and hash, not future fee consent', () => {
    expect(isShippingNoticeAcknowledgementV2(acknowledgement)).toBe(true);
    expect(matchesShippingNoticeAcknowledgementV2(quote, acknowledgement)).toBe(true);
    expect(matchesShippingNoticeAcknowledgementV2(quote, undefined)).toBe(false);
    expect(matchesShippingNoticeAcknowledgementV2(quote, { ...acknowledgement, policyRevision: 'different' })).toBe(false);
    expect(matchesShippingNoticeAcknowledgementV2(quote, { ...acknowledgement, policySha256: 'b'.repeat(64) })).toBe(false);
    expect(matchesShippingNoticeAcknowledgementV2(quote, { ...acknowledgement, amount: money('1') })).toBe(false);
    const fixed = { ...quote, pricingMode: 'FIXED' as const, notice: { ...quote.notice, ackRequired: false } };
    expect(matchesShippingNoticeAcknowledgementV2(fixed, undefined)).toBe(true);
    expect(matchesShippingNoticeAcknowledgementV2(fixed, acknowledgement)).toBe(false);
  });
});
