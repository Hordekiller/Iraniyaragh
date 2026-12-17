import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { BaleOperator } from './support-chat-bale.adapter';
import { BaleThrottled } from './support-chat-bale-throttle';
import { baleOwnerTestRequested, ownerWindowActive, type BaleOwnerOrder } from './support-chat-bale-owner-test';

type Source = {
  number: string; shippingMethod: string; shippingMethodTitle: string; addressSnapshot: unknown;
  subtotal: bigint; discount: bigint; shipping: bigint; grandTotal: bigint;
  items: readonly { sku: string; productTitle: string; variantTitle: string | null; quantity: number; unitPrice: bigint; total: bigint }[];
};
type Part = { chatId: string; text: string };
const limit = 3900;
const maxAgeMs = 24 * 60 * 60_000; // Privacy/backfill window, not a provider limit.
const prefix = '#سفارش_پرداخت_شده';

function simple(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069\u200E\u200F]/gu, ' ')
    // Display substitutions neutralize Markdown, links, tags and forged sections.
    .replace(/[\x21\x23\x2A\x5F\x60\x5B\x5D\x28\x29\x7C\x3E\x3C\x7E\x5C\x40\x3A\x2F\x2E\x2B\x3D\x2D]/gu, c => String.fromCharCode(c.charCodeAt(0) + 0xFEE0))
    .replace(/\s+/gu, ' ').trim() : '';
}

export function paidOrderBaleCutover(env: NodeJS.ProcessEnv, now = Date.now()) {
  const value = env.SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER ?? '';
  if (baleOwnerTestRequested(env) || env.NODE_ENV !== 'production' || env.SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED !== 'true' ||
      env.SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED !== 'true' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && time <= now && new Date(time).toISOString() === value ? new Date(time) : null;
}

const money = new Intl.NumberFormat('fa-IR');
function identifier(value: string) {
  // Standard order/SKU identifiers stay copyable in an inline code span.
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/u.test(value) ? '`' + value + '`' : simple(value);
}
function displayMobile(value: unknown) {
  return typeof value === 'string' && /^\+?[0-9]{7,16}$/u.test(value) ? value : simple(value);
}

export function paidOrderBaleParts(source: Source): string[] | null {
  const number = identifier(source.number), method = simple(source.shippingMethodTitle);
  const pickup = source.shippingMethod.toLowerCase() === 'pickup';
  const address = source.addressSnapshot && typeof source.addressSnapshot === 'object' && !Array.isArray(source.addressSnapshot)
    ? source.addressSnapshot as Record<string, unknown> : {};
  const recipient = simple(address.recipient), mobile = displayMobile(address.mobile);
  const province = simple(address.provinceCode), city = simple(address.city), street = simple(address.address), postal = simple(address.postalCode);
  if (!number || !method || !recipient || !mobile || (!pickup && (!province || !city || !street || !postal)) || !source.items.length) return null;
  if (source.items.some(item => !simple(item.sku) || !simple(item.productTitle) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 ||
    item.unitPrice < 0n || item.total < 0n) || [source.subtotal, source.discount, source.shipping, source.grandTotal].some(value => value < 0n)) return null;
  const amounts = [source.subtotal, source.discount, source.shipping, source.grandTotal,
    ...source.items.flatMap(item => [item.unitPrice, item.total])];
  const toman = amounts.every(value => value % 10n === 0n);
  const divisor = toman ? 10n : 1n;
  const unit = toman ? 'تومان' : 'ریال';
  const display = (amount: bigint) => money.format(amount / divisor);
  const title = prefix + ' ' + (pickup ? '#تحویل_حضوری' : '#ارسال') + '\nشماره سفارش: ' + number;
  const lines = [
    'روش تحویل: ' + method, 'گیرنده: ' + recipient + ' | تماس: ' + mobile,
    ...(!pickup ? ['مقصد: ' + [province, city, street].join('، '), 'کدپستی: ' + postal] : []),
    'جمع اقلام: ' + display(source.subtotal) + ' | تخفیف: ' + display(source.discount) + ' | ارسال: ' + display(source.shipping) + ' | پرداخت‌شده: ' + display(source.grandTotal) + ' ' + unit,
    'اقلام (قیمت‌ها به ' + unit + '):',
    ...source.items.map((item, index) => {
      const variant = simple(item.variantTitle);
      return (index + 1) + '٫ ' + simple(item.productTitle) + (variant ? '، ' + variant : '') + ' | کد: ' +
        identifier(item.sku) + ' | تعداد: ' + item.quantity + ' | واحد: ' + display(item.unitPrice) + ' | جمع: ' + display(item.total);
    }),
  ];
  const capacity = limit - title.length - 40;
  if (capacity < 100) return null;
  const sections: string[] = [];
  let section = '';
  const flush = () => { if (section) sections.push(section); section = ''; };
  for (const line of lines) {
    if (section.length + 1 + line.length > capacity) flush();
    if (line.length <= capacity) {
      section += (section ? '\n' : '') + line;
      continue;
    }
    // A genuinely oversized line is split only at Unicode scalar boundaries.
    for (const scalar of line) {
      if (section.length + scalar.length > capacity) flush();
      section += scalar;
    }
  }
  if (section) sections.push(section);
  return sections.map((part, i) => title + '\nبخش ' + (i + 1) + '/' + sections.length + '\n' + part);
}

export async function processOnePaidOrderBale({
  prisma, operators, cutover, send, signal, ownerOrder = null,
}: {
  prisma: PrismaService; operators: readonly [BaleOperator, BaleOperator]; cutover: Date;
  send: (notice: Part) => Promise<unknown>; signal: AbortSignal; ownerOrder?: BaleOwnerOrder | null;
}) {
  if (signal.aborted || (ownerOrder && (!ownerWindowActive(ownerOrder.window) ||
    cutover.getTime() !== ownerOrder.window.startsAt.getTime())) ||
    (baleOwnerTestRequested() && !ownerOrder)) return 'disabled';
  // Prisma binds Dates as timestamptz, but our stored timestamps are UTC without a
  // zone. Normalize bound values, not columns, to preserve index comparisons.
  const fresh = new Date(Date.now() - maxAgeMs);
  const scope = ownerOrder?.window.routingVersion ?? null;
  const claimed = await prisma.$transaction(async tx => {
    const ownerPredicate = ownerOrder ? Prisma.sql`
      AND o."id" = ${ownerOrder.orderId}
      AND o."grandTotal" = ${ownerOrder.amountRial}
      AND EXISTS (SELECT 1 FROM "Customer" c WHERE c."id" = o."customerId" AND c."userId" = ${ownerOrder.window.userId})
      AND CURRENT_TIMESTAMP < ${ownerOrder.window.expiresAt}::timestamptz
      AND v."createdAt" < (${ownerOrder.window.expiresAt}::timestamptz AT TIME ZONE 'UTC')
      AND v."createdAt" >= (${ownerOrder.window.startsAt}::timestamptz AT TIME ZONE 'UTC')
      AND e."createdAt" >= (${ownerOrder.window.startsAt}::timestamptz AT TIME ZONE 'UTC')
      AND NOT EXISTS (SELECT 1 FROM "BalePaidOrderDelivery" seen
        WHERE seen."ownerTestScope" = ${scope}::text AND seen."orderId" <> o."id")
      ` : Prisma.empty;
    const [candidate] = await tx.$queryRaw<{ id: string; nextPart: number | null; digest: string | null }[]>`
      SELECT o."id", d."nextPart", d."digest"
      FROM "OutboxEffect" e JOIN "OutboxEvent" v ON v."id" = e."eventId"
      JOIN "Payment" p ON p."id" = v."aggregateId" AND p."orderId" = e."subjectId"
      JOIN "Order" o ON o."id" = e."subjectId"
      LEFT JOIN "BalePaidOrderDelivery" d ON d."orderId" = o."id"
      WHERE e."kind" = 'CUSTOMER_ORDER_PAID'
        AND e."status" IN ('PENDING','COMPLETED','FAILED') AND e."createdAt" >= (${fresh}::timestamptz AT TIME ZONE 'UTC')
        AND v."topic" = 'PAYMENT_VERIFIED' AND v."aggregateType" = 'payment' AND v."createdAt" >= (${fresh}::timestamptz AT TIME ZONE 'UTC')
        AND o."createdAt" >= (${cutover}::timestamptz AT TIME ZONE 'UTC') AND o."status" = 'PAID'
        AND p."status" = 'PAID' AND p."gatewayEnvironment" = 'live' AND p."amount" = o."grandTotal"
        AND p."refundedAmount" = 0 AND p."authority" <> '' AND p."referenceId" <> ''
        AND NOT EXISTS (SELECT 1 FROM "DoorOrder" w WHERE w."id" = o."id")
        AND (d."orderId" IS NULL OR (d."state" = 'READY' AND d."ownerTestScope" IS NOT DISTINCT FROM ${scope}::text))
        ${ownerPredicate}
      ORDER BY e."createdAt", e."id" LIMIT 1 FOR UPDATE OF o SKIP LOCKED`;
    if (!candidate) return null;
    const source = await tx.order.findUnique({
      where: { id: candidate.id },
      select: { number: true, shippingMethod: true, shippingMethodTitle: true, addressSnapshot: true,
        subtotal: true, discount: true, shipping: true, grandTotal: true, items: {
          orderBy: { ordinal: 'asc' }, select: { sku: true, productTitle: true, variantTitle: true, quantity: true, unitPrice: true, total: true },
        } },
    });
    const text = source ? paidOrderBaleParts(source) : null;
    const parts = text ? operators.flatMap(({ chatId }) => text.map(part => ({ chatId, text: part }))) : null;
    const digest = parts ? createHash('sha256').update(JSON.stringify([candidate.id, operators, parts])).digest('hex') : '';
    const n = candidate.nextPart ?? 0;
    const part = parts?.[n];
    const valid = part && (!candidate.digest || candidate.digest === digest);
    const state = valid ? 'CLAIMED' : 'BLOCKED';
    const count = await tx.$executeRaw`
      INSERT INTO "BalePaidOrderDelivery" ("orderId", "nextPart", "digest", "state", "ownerTestScope")
      VALUES (${candidate.id}, ${n}, ${digest}, ${state}, ${scope})
      ON CONFLICT ("orderId") DO UPDATE SET "state" = EXCLUDED."state", "updatedAt" = CURRENT_TIMESTAMP
      WHERE "BalePaidOrderDelivery"."state" = 'READY' AND "BalePaidOrderDelivery"."nextPart" = ${n}
        AND "BalePaidOrderDelivery"."ownerTestScope" IS NOT DISTINCT FROM EXCLUDED."ownerTestScope"`;
    return valid && count === 1 ? { id: candidate.id, n, part, last: n + 1 === parts?.length } : null;
  });
  if (!claimed) return 'idle';
  let result: unknown;
  let throttle: BaleThrottled | undefined;
  try { if (!signal.aborted && (!ownerOrder || ownerWindowActive(ownerOrder.window))) result = await send(claimed.part); }
  catch (error) { if (error instanceof BaleThrottled) throttle = error; }
  const confirmed = typeof result === 'string' && /^[1-9][0-9]{0,19}$/.test(result);
  try {
    await prisma.$executeRaw`
      UPDATE "BalePaidOrderDelivery"
      SET "state" = ${confirmed ? (claimed.last ? 'DONE' : 'READY') : 'UNCERTAIN'},
          "nextPart" = ${confirmed ? claimed.n + 1 : claimed.n}, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "orderId" = ${claimed.id} AND "nextPart" = ${claimed.n} AND "state" = 'CLAIMED'`;
  } catch (error) { if (!throttle) throw error; }
  if (throttle) throw throttle;
  return confirmed ? 'sent' : 'uncertain';
}
