/**
 * Candidate-only versioned checkout contract. No v1 export, route, policy,
 * notice copy, or runtime activation is supplied here. These validators check
 * wire consistency, never compute an authoritative price or grant consent.
 */
import type { Money } from './index';
import type { CheckoutAddress, ShippingQuote, CartView, CheckoutOrder, CheckoutReservation } from './cart';
import type { ApiSuccess } from './api';
import type { SalesSource } from './operational-reports';

export const SHIPPING_QUOTE_CONTRACT_VERSION = 2 as const;
export const SHIPPING_NOTICE_FORMAT_VERSION = 1 as const;
export const SHIPPING_NOTICE_PURPOSE = 'QUOTE_NOTICE_ONLY' as const;

export type ShippingQuoteCapabilityV2 = {
  quoteContractVersion: typeof SHIPPING_QUOTE_CONTRACT_VERSION;
  noticeFormatVersion: typeof SHIPPING_NOTICE_FORMAT_VERSION;
};
export type ShippingPricingModeV2 = 'FIXED' | 'ESTIMATED' | 'PICKUP';
export type ShippingCustomerCommitmentV2 = 'STANDARD' | 'FREE_GUARANTEED' | 'NO_SHIPMENT';

export type ShippingNoticeV2 = {
  policyRevision: string;
  policySha256: string;
  locale: 'fa-IR';
  title: string;
  body: string;
  ackRequired: boolean;
  purpose: typeof SHIPPING_NOTICE_PURPOSE;
};
export type ShippingNoticeAcknowledgementV2 = {
  policyRevision: string;
  policySha256: string;
  purpose: typeof SHIPPING_NOTICE_PURPOSE;
  accepted: true;
};

export type ShippingQuoteV2 = Omit<ShippingQuote, 'promotionDiscount' | 'shippingDiscount'> & {
  contractVersion: typeof SHIPPING_QUOTE_CONTRACT_VERSION;
  /** Existing amount is gross shipping; combined promotionDiscount includes shippingDiscount. */
  promotionDiscount: Money;
  shippingDiscount: Money;
  itemDiscount: Money;
  netShippingAmount: Money;
  payableAmount: Money;
  pricingMode: ShippingPricingModeV2;
  customerCommitment: ShippingCustomerCommitmentV2;
  notice: ShippingNoticeV2;
};
export type CheckoutAddressV2 = CheckoutAddress & Required<Pick<CheckoutAddress, 'destination'>>;
export type CheckoutPreviewRequestV2 = { address: CheckoutAddressV2; capability: ShippingQuoteCapabilityV2 };
export type CheckoutRequestV2 = {
  address: CheckoutAddressV2;
  shippingQuoteId: string;
  salesSource?: SalesSource;
  quoteContractVersion: typeof SHIPPING_QUOTE_CONTRACT_VERSION;
  noticeAcknowledgement?: ShippingNoticeAcknowledgementV2;
};

export type CheckoutPreviewResponseV2 = ApiSuccess<{ cart: CartView; shipping: ShippingQuoteV2[] }>;
export type CheckoutResponseV2 = ApiSuccess<{
  order: Omit<CheckoutOrder, 'shippingQuote'> & { shippingQuote: ShippingQuoteV2 };
  reservations: CheckoutReservation[];
}>;

type RecordValue = Record<string, unknown>;

/** Only wire-shaped data objects; optional keys, when present, must have values. */
function exactObject(value: unknown, required: readonly string[], optional: readonly string[] = []): value is RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  if (!required.every(key => Object.prototype.hasOwnProperty.call(value, key))) return false;
  return keys.every(key => {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) return false;
    const field = Object.getOwnPropertyDescriptor(value, key);
    return !!field?.enumerable && 'value' in field && field.value !== undefined;
  });
}

function plainText(value: unknown, max: number, multiline = false): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value &&
    [...value].every(character => {
      const code = character.codePointAt(0)!;
      return (code >= 32 && code !== 127) || (multiline && code === 10);
    });
}
const policyRevision = (value: unknown) => plainText(value, 100) && /^[A-Za-z0-9._:-]+$/u.test(value);
const policySha = (value: unknown) => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);
const quoteId = (value: unknown) => plainText(value, 128) && /^[A-Za-z0-9_-]+$/u.test(value);
const maxRial = 9223372036854775807n;

function nonnegativeRial(value: unknown): bigint | null {
  if (!exactObject(value, ['amount', 'currency']) || value.currency !== 'IRR' ||
      typeof value.amount !== 'string' || value.amount.trim() !== value.amount ||
      !/^(0|[1-9][0-9]{0,18})$/u.test(value.amount)) return null;
  const rial = BigInt(value.amount);
  return rial <= maxRial ? rial : null;
}

function isNotice(value: unknown): value is ShippingNoticeV2 {
  return exactObject(value, ['policyRevision', 'policySha256', 'locale', 'title', 'body', 'ackRequired', 'purpose']) &&
    policyRevision(value.policyRevision) && policySha(value.policySha256) && value.locale === 'fa-IR' &&
    plainText(value.title, 160) && plainText(value.body, 2000, true) && typeof value.ackRequired === 'boolean' &&
    value.purpose === SHIPPING_NOTICE_PURPOSE;
}

export function isShippingNoticeAcknowledgementV2(value: unknown): value is ShippingNoticeAcknowledgementV2 {
  return exactObject(value, ['policyRevision', 'policySha256', 'purpose', 'accepted']) &&
    policyRevision(value.policyRevision) && policySha(value.policySha256) && value.purpose === SHIPPING_NOTICE_PURPOSE &&
    value.accepted === true;
}

function isCapability(value: unknown): value is ShippingQuoteCapabilityV2 {
  return exactObject(value, ['quoteContractVersion', 'noticeFormatVersion']) &&
    value.quoteContractVersion === SHIPPING_QUOTE_CONTRACT_VERSION && value.noticeFormatVersion === SHIPPING_NOTICE_FORMAT_VERSION;
}

/**
 * The caller must pass the existing strict checkout address validator/normalizer
 * (including destination IDs, Iranian mobile/postal code, and bounded fields).
 * Reject unknown keys first; preserve normalized address and explicit destination.
 * This module does not replace the server's geographic/ownership checks.
 */
type NormalizeAddress = (address: unknown) => CheckoutAddress | null;
function addressV2(value: unknown, normalizeAddress: NormalizeAddress): CheckoutAddressV2 | null {
  if (!exactObject(value, ['provinceCode', 'city', 'address', 'postalCode', 'recipient', 'mobile', 'destination']) ||
      !exactObject(value.destination, ['version', 'provinceId', 'cityId'])) return null;
  try {
    const normalized = normalizeAddress(value);
    return normalized?.destination ? { ...normalized, destination: normalized.destination } : null;
  } catch {
    return null;
  }
}

export function parseCheckoutPreviewRequestV2(value: unknown, normalizeAddress: NormalizeAddress): CheckoutPreviewRequestV2 | null {
  if (!exactObject(value, ['address', 'capability']) || !isCapability(value.capability)) return null;
  const address = addressV2(value.address, normalizeAddress);
  return address ? { address, capability: { ...value.capability } } : null;
}

export function parseCheckoutRequestV2(value: unknown, normalizeAddress: NormalizeAddress): CheckoutRequestV2 | null {
  if (!exactObject(value, ['address', 'shippingQuoteId', 'quoteContractVersion'], ['salesSource', 'noticeAcknowledgement']) ||
      value.quoteContractVersion !== SHIPPING_QUOTE_CONTRACT_VERSION || !quoteId(value.shippingQuoteId) ||
      (value.salesSource !== undefined && value.salesSource !== 'TOROB' && value.salesSource !== 'EMALLS' && value.salesSource !== 'ANDROID_APP') ||
      (value.noticeAcknowledgement !== undefined && !isShippingNoticeAcknowledgementV2(value.noticeAcknowledgement))) return null;
  const address = addressV2(value.address, normalizeAddress);
  return address ? {
    address, shippingQuoteId: value.shippingQuoteId as string, quoteContractVersion: SHIPPING_QUOTE_CONTRACT_VERSION,
    ...(value.salesSource !== undefined ? { salesSource: value.salesSource } : {}),
    ...(value.noticeAcknowledgement !== undefined ? { noticeAcknowledgement: { ...value.noticeAcknowledgement } } : {}),
  } : null;
}

/**
 * Validate a SERVER-provided quote and cart subtotal. All five amounts must be
 * present and exact; BigInt is used only to reject inconsistent snapshots.
 * Never derive a replacement payable, infer a policy from zero, or accept a
 * client-provided quote as authority. A missing/unsupported V2 value fails closed.
 */
export function isShippingQuoteV2(value: unknown, cartSubtotal: unknown): value is ShippingQuoteV2 {
  if (!exactObject(value, [
    'quoteId', 'method', 'title', 'amount', 'promotionDiscount', 'shippingDiscount', 'policyRevision',
    'pricePolicyRevision', 'cartVersion', 'expiresAt', 'contractVersion', 'payableAmount', 'itemDiscount',
    'netShippingAmount', 'pricingMode', 'customerCommitment', 'notice',
  ], ['tradeItemDiscount']) || value.contractVersion !== SHIPPING_QUOTE_CONTRACT_VERSION || !quoteId(value.quoteId) ||
    !plainText(value.method, 64) || !/^[a-z][a-z0-9-]*$/u.test(value.method) || !plainText(value.title, 160) ||
    !policyRevision(value.policyRevision) || !policyRevision(value.pricePolicyRevision) ||
    typeof value.cartVersion !== 'number' || !Number.isSafeInteger(value.cartVersion) || value.cartVersion < 1 ||
    typeof value.expiresAt !== 'string' || value.expiresAt.length !== 24 ||
    !Number.isFinite(Date.parse(value.expiresAt)) || new Date(value.expiresAt).toISOString() !== value.expiresAt ||
    (value.pricingMode !== 'FIXED' && value.pricingMode !== 'ESTIMATED' && value.pricingMode !== 'PICKUP') ||
    (value.customerCommitment !== 'STANDARD' && value.customerCommitment !== 'FREE_GUARANTEED' && value.customerCommitment !== 'NO_SHIPMENT') ||
    !isNotice(value.notice)) return false;

  const subtotal = nonnegativeRial(cartSubtotal);
  const gross = nonnegativeRial(value.amount);
  const promotion = nonnegativeRial(value.promotionDiscount);
  const shipping = nonnegativeRial(value.shippingDiscount);
  const item = nonnegativeRial(value.itemDiscount);
  const net = nonnegativeRial(value.netShippingAmount);
  const payable = nonnegativeRial(value.payableAmount);
  const trade = value.tradeItemDiscount === undefined ? 0n : nonnegativeRial(value.tradeItemDiscount);
  if (subtotal === null || gross === null || promotion === null || shipping === null ||
      item === null || net === null || payable === null || trade === null) return false;
  if (shipping > gross || item > subtotal || trade > item ||
      promotion !== item + shipping || net !== gross - shipping || payable !== subtotal - item + net) return false;

  // Separate pricing and commitment axes: an estimated carrier charge may
  // coexist with a server-guaranteed free delivery for the customer.
  if (value.pricingMode === 'ESTIMATED' && !value.notice.ackRequired) return false;
  if (value.pricingMode === 'PICKUP') return value.customerCommitment === 'NO_SHIPMENT' && gross === 0n && shipping === 0n;
  if (value.customerCommitment === 'NO_SHIPMENT') return false;
  if (value.customerCommitment === 'FREE_GUARANTEED') return net === 0n;
  return net > 0n;
}

/**
 * Checks the exact notice scope and version, NOT ownership, expiry, consent
 * evidence or authority. Must run against a validated server-owned quote in
 * the consuming transaction. An acknowledgement never authorizes later fees.
 */
export function matchesShippingNoticeAcknowledgementV2(quote: ShippingQuoteV2, acknowledgement: unknown): boolean {
  if (!quote.notice.ackRequired) return acknowledgement === undefined;
  return isShippingNoticeAcknowledgementV2(acknowledgement) &&
    acknowledgement.policyRevision === quote.notice.policyRevision &&
    acknowledgement.policySha256 === quote.notice.policySha256;
}
