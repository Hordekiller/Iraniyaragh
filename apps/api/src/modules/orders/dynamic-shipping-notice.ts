/** Inactive, internal quote-notice commissioning foundation. No public route,
 * payment authorization, customer communication, or production activation. */
import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma, type ShippingQuote, type ShippingQuoteNoticeEvidence } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { CheckoutAddress, ShippingQuoteV2, ShippingNoticeV2 } from '@iranyaragh/contracts';
import { shippingQuoteContract } from './shipping-quote.port';
import { revalidateDynamicShippingQuoteCandidate, writeDynamicShippingQuoteCandidateInTransaction } from './dynamic-shipping-quote-writer';

const changed = () => new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED', message: 'Shipping quote or its notice is no longer valid.' });
const unavailable = () => new ConflictException({ code: 'SHIPPING_UNAVAILABLE', message: 'Dynamic shipping notice is not commissioned.' });
const money = (amount: bigint) => ({ amount: amount.toString(), currency: 'IRR' as const });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const MAX_DB_IRR = 9223372036854775807n;

// Merchant review of this exact copy, commercial policy and settlement
// workflow is required before the digest is configured. The free promise
// never permits additional collection. Acknowledgement is notice-only.
const STANDARD_NOTICE = {
  policyRevision: 'shipping-estimate-notice-fa-v1-standard',
  locale: 'fa-IR', title: 'اطلاعیه مهم هزینه ارسال',
  body: 'هزینه ارسال نمایش‌داده‌شده برآورد اولیه است و ۱۰۰٪ قطعی نیست. مبلغ نهایی هزینه حمل پس از بسته‌بندی، وزن‌کشی دقیق مرسوله و تأیید تعرفه شرکت حمل‌ونقل به‌روزرسانی خواهد شد. در صورت وجود اختلاف هزینه، پیش از دریافت هرگونه مبلغ اضافی با مشتری هماهنگ می‌شود.',
  ackRequired: true, purpose: 'QUOTE_NOTICE_ONLY',
} as const;
const FREE_NOTICE = {
  policyRevision: 'shipping-estimate-notice-fa-v1-free',
  locale: 'fa-IR', title: 'ارسال رایگان',
  body: 'هزینه ارسال این سفارش برای شما رایگان است. هزینه واقعی حمل پس از وزن‌کشی ثبت می‌شود، اما بابت افزایش هزینه حمل این سفارش مبلغ اضافی از شما دریافت نخواهد شد.',
  ackRequired: true, purpose: 'QUOTE_NOTICE_ONLY',
} as const;

export const SHIPPING_NOTICE_APPROVAL_SHA256 = digest([STANDARD_NOTICE, FREE_NOTICE]);

function requireCommissioned(env: Readonly<Record<string, string | undefined>>) {
  if (env.SHIPPING_V2_DYNAMIC_ENABLED !== 'true' ||
      env.SHIPPING_V2_NOTICE_EVIDENCE_ENABLED !== 'true' ||
      env.SHIPPING_V2_NOTICE_APPROVAL_SHA256 !== SHIPPING_NOTICE_APPROVAL_SHA256) throw unavailable();
}

export function projectCommissionedDynamicShippingQuote(quote: ShippingQuote, env: Readonly<Record<string, string | undefined>> = process.env): ShippingQuoteV2 {
  requireCommissioned(env);
  if (quote.mode !== 'DYNAMIC' || quote.shippingDiscount === null || quote.amount <= 0n || !Number.isFinite(quote.expiresAt.getTime())) throw changed();
  const net = quote.amount - quote.shippingDiscount;
  const item = quote.promotionDiscount - quote.shippingDiscount;
  const commitment = net === 0n ? 'FREE_GUARANTEED' : 'STANDARD';
  const noticeBody = commitment === 'FREE_GUARANTEED' ? FREE_NOTICE : STANDARD_NOTICE;
  const notice: ShippingNoticeV2 = { ...noticeBody, policySha256: digest(noticeBody) };
  const out: ShippingQuoteV2 = { ...shippingQuoteContract(quote), contractVersion: 2, pricingMode: 'ESTIMATED',
    customerCommitment: commitment, promotionDiscount: money(quote.promotionDiscount),
    shippingDiscount: money(quote.shippingDiscount), itemDiscount: money(item), netShippingAmount: money(net),
    payableAmount: money(quote.subtotal - item + net), notice };
  // Inputs originate from the database, but fail closed on impossible amounts
  // or unsupported wire values. Contract tests independently verify the result.
  if ([quote.subtotal, quote.amount, quote.promotionDiscount, quote.shippingDiscount, item, net, quote.subtotal - item + net]
    .some(value => value < 0n || value > MAX_DB_IRR) || item > quote.subtotal ||
    !/^[A-Za-z0-9_-]{1,128}$/u.test(quote.id) || !/^[a-z][a-z0-9-]{0,63}$/u.test(quote.methodCode) ||
    quote.methodTitle.trim() !== quote.methodTitle || quote.methodTitle.length === 0 || [...quote.methodTitle].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
    [quote.policyRevision, quote.pricePolicyRevision].some(value => !/^[A-Za-z0-9._:-]{1,100}$/u.test(value)) ||
    !Number.isSafeInteger(quote.cartVersion) || quote.cartVersion < 1 || out.expiresAt.length !== 24) throw changed();
  return out;
}

// Request acknowledgement is an exact primitive-only JSON record; callers do
// not supply amounts, notice copy, actors, or additional-charge consent.
function matchesAcknowledgement(projected: ShippingQuoteV2, value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const expected = { policyRevision: projected.notice.policyRevision, policySha256: projected.notice.policySha256,
    purpose: 'QUOTE_NOTICE_ONLY', accepted: true };
  const keys = Reflect.ownKeys(value);
  return keys.length === Object.keys(expected).length && Object.entries(expected).every(([key, required]) => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return !!field?.enumerable && 'value' in field && field.value === required;
  });
}

function sameNotice(stored: ShippingQuoteNoticeEvidence, expected: ShippingQuoteV2) {
  const { notice } = expected;
  return stored.pricingMode === expected.pricingMode &&
    stored.customerCommitment === expected.customerCommitment && stored.policyRevision === notice.policyRevision &&
    stored.policySha256 === notice.policySha256 && stored.locale === notice.locale &&
    stored.title === notice.title && stored.body === notice.body &&
    stored.purpose === notice.purpose && stored.ackRequired === notice.ackRequired;
}

type IssueInput = { userId: string; address: CheckoutAddress; capability: unknown };

/** All writes use one serializable transaction; nothing is returned if a
 * missing/mismatched policy or DB failure prevents durable notice evidence. */
export async function issueDynamicShippingQuoteWithNotice(prisma: PrismaService, input: IssueInput) {
  requireCommissioned(process.env);
  return prisma.$transaction(async tx => {
    const quote = await writeDynamicShippingQuoteCandidateInTransaction(tx, input);
    const projected = projectCommissionedDynamicShippingQuote(quote);
    const evidence = await tx.shippingQuoteEvidence.findUnique({ where: { quoteId: quote.id }, select: { id: true } });
    if (!evidence) throw changed();
    await tx.shippingQuoteNoticeEvidence.create({ data: { quoteEvidenceId: evidence.id, pricingMode: projected.pricingMode,
      customerCommitment: projected.customerCommitment, ...projected.notice } });
    return projected;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 2000, timeout: 10000 });
}

/** A future checkout port must call within its existing serializable order
 * transaction, before any money, reservation, or order writes. */
export async function requireDynamicShippingQuoteWithNotice(tx: Prisma.TransactionClient, input: {
  quoteId: string; customerId: string; address: CheckoutAddress; capability: unknown; now: Date; acknowledgement: unknown;
}) {
  requireCommissioned(process.env);
  const quote = await revalidateDynamicShippingQuoteCandidate(tx, input);
  const projected = projectCommissionedDynamicShippingQuote(quote);
  const stored = await tx.shippingQuoteNoticeEvidence.findUnique({ where: { quoteEvidenceId: quote.evidence!.id } });
  if (!stored || stored.acknowledgedAt !== null || !sameNotice(stored, projected) ||
      !matchesAcknowledgement(projected, input.acknowledgement)) throw changed();
  return quote;
}

/** Only after the quote and its evidence have been linked to the order, in
 * the same transaction. This records exact notice acknowledgement and never
 * confers permission for additional shipping fees. */
export async function recordDynamicShippingNoticeAcknowledgement(tx: Prisma.TransactionClient, input: {
  quoteId: string; customerId: string; userId: string; orderId: string; requestId: string; now: Date; acknowledgement: unknown;
}) {
  requireCommissioned(process.env);
  if (!/^[A-Za-z0-9._:-]{1,100}$/u.test(input.requestId)) throw changed();
  const quote = await tx.shippingQuote.findUnique({ where: { id: input.quoteId }, include: { evidence: { include: { notice: true } }, customer: { select: { userId: true } } } });
  const stored = quote?.evidence?.notice;
  if (!quote || !stored || quote.customerId !== input.customerId || quote.customer.userId !== input.userId ||
      quote.orderId !== input.orderId || quote.evidence?.orderId !== input.orderId ||
      quote.consumedAt?.getTime() !== input.now.getTime() || stored.acknowledgedAt !== null) throw changed();
  const projected = projectCommissionedDynamicShippingQuote(quote);
  if (!sameNotice(stored, projected) || !matchesAcknowledgement(projected, input.acknowledgement)) throw changed();
  const result = await tx.shippingQuoteNoticeEvidence.updateMany({
    where: { quoteEvidenceId: stored.quoteEvidenceId, acknowledgedAt: null },
    data: { acknowledgedAt: input.now, ackActorId: input.userId, ackRequestId: input.requestId },
  });
  if (result.count !== 1) throw changed();
}
