import { createHash } from 'node:crypto';
import { normalizeIranianMobile } from '../auth/mobile';
import type { PrismaService } from '../../database/prisma.service';

export type BaleOwnerWindow = Readonly<{ userId: string; startsAt: Date; expiresAt: Date; routingVersion: string }>;
export type BaleOwnerOrder = Readonly<{ window: BaleOwnerWindow; orderId: string; amountRial: bigint }>;
type VerifiedOwnerContact = Readonly<{ mobile: string; verifiedAt: Date }>;
type OwnerContactRow = Readonly<{
  mobile: string | null; isMobileVerified: boolean; mobileVerifiedAt: Date | null; status: string;
}>;

export function commissioningMobile(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 32 ? normalizeIranianMobile(value)?.value ?? null : null;
}

export function verifiedOwnerContact(row: OwnerContactRow | null | undefined): VerifiedOwnerContact | null {
  const mobile = commissioningMobile(row?.mobile);
  return row?.status === 'ACTIVE' && row.isMobileVerified && row.mobileVerifiedAt &&
    Number.isFinite(row.mobileVerifiedAt.getTime()) && mobile ? { mobile, verifiedAt: row.mobileVerifiedAt } : null;
}

export const ownerContactSelection = { mobile: true, isMobileVerified: true, mobileVerifiedAt: true, status: true } as const;

export async function readVerifiedOwnerContact(prisma: Pick<PrismaService,'user'>, userId: string) {
  return verifiedOwnerContact(await prisma.user.findUnique({ where: { id: userId }, select: ownerContactSelection }));
}

/** Distinct from the ledger's window identifier: an old chat body must not
 * inherit a newly registered or reverified number in the same window. */
export function ownerContactRoutingVersion(window: BaleOwnerWindow, contact: VerifiedOwnerContact) {
  return 'bale-owner-v1:' + createHash('sha256')
    .update(JSON.stringify([window.routingVersion, contact.mobile, contact.verifiedAt.toISOString()])).digest('hex');
}

export const baleOwnerTestRequested = (env = process.env) => env.SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED === 'true';
const id = /^[A-Za-z0-9_-]{12,128}$/u;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const MAX_OWNER_TEST_MS = 15 * 60_000;
// Positive and bounded to avoid oversized BigInt text and signed BIGINT overflow.
const MAX_RIAL = 9_223_372_036_854_775_807n;

function instant(value: string | undefined) {
  if (!value || !iso.test(value)) return null;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value ? time : null;
}

export function baleOwnerWindow(env = process.env): BaleOwnerWindow | null {
  const userId = env.SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID;
  const startsAt = instant(env.SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT);
  const expiresAt = instant(env.SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT);
  if (!baleOwnerTestRequested(env) || env.NODE_ENV !== 'production' ||
      env.SUPPORT_CHAT_BALE_OWNER_TEST_DISCLOSURE_APPROVED !== 'true' || env.SUPPORT_CHAT_ENABLED !== 'true' ||
      env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED !== 'true' || !userId || !id.test(userId) ||
      !startsAt || !expiresAt) return null;
  const duration = expiresAt.getTime() - startsAt.getTime();
  if (duration <= 0 || duration > MAX_OWNER_TEST_MS) return null;
  // No raw owner ID in the routing marker; overlap or reconfiguration never reuses a marker.
  const hash = createHash('sha256').update(JSON.stringify([userId, startsAt.toISOString(), expiresAt.toISOString()])).digest('hex');
  return { userId, startsAt, expiresAt, routingVersion: 'bale-owner-v1:' + hash };
}

export function ownerWindowActive(window: BaleOwnerWindow | null, now = Date.now()): window is BaleOwnerWindow {
  return !!window && window.startsAt.getTime() <= now && now < window.expiresAt.getTime();
}

export function ownerWindowFor(userId: string, env = process.env, now = Date.now()) {
  const window = baleOwnerWindow(env);
  return ownerWindowActive(window, now) && userId === window.userId ? window : null;
}

export function baleOwnerOrder(env = process.env): BaleOwnerOrder | null {
  const window = baleOwnerWindow(env);
  const orderId = env.SUPPORT_CHAT_BALE_OWNER_TEST_ORDER_ID;
  const amount = env.SUPPORT_CHAT_BALE_OWNER_TEST_AMOUNT_IRR;
  if (!window || !orderId || !id.test(orderId) || !amount || !/^[1-9][0-9]{0,18}$/u.test(amount)) return null;
  const amountRial = BigInt(amount);
  return amountRial <= MAX_RIAL ? { window, orderId, amountRial } : null;
}
