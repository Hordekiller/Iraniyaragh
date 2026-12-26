import type { Prisma } from '@prisma/client';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { loyaltyRedemptionPolicy, loyaltyRedemptionTermsDigest } from './loyalty-redemption-policy';
import { applyLoyaltyReservationEvidence, planLoyaltyReservation, type LoyaltyReservation } from './loyalty-redemption-reservation';

type Tx = Prisma.TransactionClient;
type Stored = Omit<LoyaltyReservation, 'state'> & {
  state: 'RESERVED' | 'CONSUMED' | 'RELEASED';
  paymentId: string | null;
  releaseReason: 'CANCELLED' | 'EXPIRED' | null;
  eligibleGoodsIrr: bigint;
  payableBeforeLoyaltyIrr: bigint;
};
type OrderRef = Readonly<{ orderId: string; customerId: string }>;
type ReserveInput = OrderRef & Readonly<{
  checkoutFingerprint: string;
  quotedTermsDigest: string;
  quotedDiscountIrr: bigint;
  requestedPoints: bigint;
  eligibleGoodsIrr: bigint;
  payableBeforeLoyaltyIrr: bigint;
}>;

async function lock(tx: Tx, ref: OrderRef) {
  const [level] = await tx.$queryRaw<{ isolation: string }[]>`SELECT current_setting('transaction_isolation') AS isolation`;
  if (level?.isolation !== 'serializable') throw new Error('Loyalty reservation requires a Serializable transaction.');
  const [hi, lo] = advisoryLockIdKey('order', ref.orderId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int, ${lo}::int)`;
  const [order] = await tx.$queryRaw<{ status: string; grandTotal: bigint }[]>`
    SELECT status::text, "grandTotal" FROM "Order"
    WHERE id = ${ref.orderId} AND "customerId" = ${ref.customerId}`;
  if (!order) return null;
  const customers = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Customer" WHERE id = ${ref.customerId} FOR UPDATE`;
  return customers.length === 1 ? order : null;
}

async function stored(tx: Tx, orderId: string) {
  const [row] = await tx.$queryRaw<Stored[]>`
    SELECT "orderId", "customerId", "checkoutFingerprint", COALESCE("policyRevision", 'percent-' || "tierVersion"::text) AS "policyRevision", "tierPercent", "termsDigest",
      "irrPerPoint", points, "eligibleGoodsIrr", "payableBeforeLoyaltyIrr", "discountIrr", "paymentIrr",
      state::text, "paymentId", "releaseReason"::text
    FROM "LoyaltyRedemptionReservation" WHERE "orderId" = ${orderId}`;
  return row ?? null;
}
function snapshot(row: Stored): LoyaltyReservation {
  const terms = {
    orderId: row.orderId, customerId: row.customerId, checkoutFingerprint: row.checkoutFingerprint,
    policyRevision: row.policyRevision, termsDigest: row.termsDigest, irrPerPoint: row.irrPerPoint,
    points: row.points, discountIrr: row.discountIrr, paymentIrr: row.paymentIrr,
    ...(row.tierPercent && { tierPercent: row.tierPercent }),
  };
  if (row.state === 'RESERVED') return { ...terms, state: 'RESERVED' };
  if (row.state === 'CONSUMED' && row.paymentId) return { ...terms, state: 'CONSUMED', paymentId: row.paymentId };
  if (row.state === 'RELEASED' && row.releaseReason) return { ...terms, state: 'RELEASED', releaseReason: row.releaseReason };
  throw new Error('Invalid persisted loyalty state.');
}

/**
 * Internal persistence primitive; intentionally not registered with checkout.
 * All quote evidence must come from the authoritative, locked checkout, and
 * the created unpaid order must already use the exact proposed payment total.
 * Existing refund/award writers must be coordinated before activation.
 */
export async function reserveLoyaltyForOrderIn(tx: Tx, input: ReserveInput, env: NodeJS.ProcessEnv = process.env) {
  const policy = loyaltyRedemptionPolicy(env);
  if (!policy) return null;
  const order = await lock(tx, input);
  if (!order || (order.status !== 'DRAFT' && order.status !== 'PENDING_PAYMENT')) return null;
  const prior = await stored(tx, input.orderId);
  if (prior) {
    return prior.state === 'RESERVED' && prior.customerId === input.customerId &&
      prior.checkoutFingerprint === input.checkoutFingerprint && prior.termsDigest === input.quotedTermsDigest &&
      prior.policyRevision === policy.revision && prior.termsDigest === loyaltyRedemptionTermsDigest(policy) &&
      prior.paymentIrr === order.grandTotal && prior.irrPerPoint === policy.irrPerPoint &&
      prior.points === input.requestedPoints && prior.discountIrr === input.quotedDiscountIrr &&
      prior.eligibleGoodsIrr === input.eligibleGoodsIrr && prior.payableBeforeLoyaltyIrr === input.payableBeforeLoyaltyIrr
      ? snapshot(prior) : null;
  }
  const [balance] = await tx.$queryRaw<{ ledger: string; held: string; reconciled: boolean }[]>`
    SELECT (
      COALESCE((SELECT SUM(l.points) FROM "LoyaltyEntry" l WHERE l."customerId" = ${input.customerId}), 0)
      - COALESCE((SELECT SUM(h.points) FROM "LoyaltyRedemptionReservation" h
          WHERE h."customerId" = ${input.customerId} AND h.state = 'CONSUMED'), 0)
    )::text AS ledger, COALESCE((SELECT SUM(h.points) FROM "LoyaltyRedemptionReservation" h
          WHERE h."customerId" = ${input.customerId} AND h.state = 'RESERVED'), 0)::text AS held,
    NOT EXISTS (
      SELECT 1 FROM "OutboxEvent" e
      JOIN "Payment" p ON p.id = e."aggregateId" AND e."aggregateType" = 'payment'
      JOIN "Order" o ON o.id = p."orderId"
      LEFT JOIN "LoyaltyReferral" r ON r."customerId" = o."customerId"
      WHERE e.topic IN ('PAYMENT_VERIFIED','PAYMENT_REFUNDED') AND e."consumedAt" IS NULL
        AND p."gatewayEnvironment" = 'live'
        AND (o."customerId" = ${input.customerId} OR r."inviterId" = ${input.customerId})
    ) AS reconciled`;
  if (!balance) return null;
  const plan = planLoyaltyReservation(policy, { ...input, ledgerPoints: BigInt(balance.ledger),
    heldPoints: BigInt(balance.held), reconciledLedger: balance.reconciled });
  if (!plan || plan.reservation.paymentIrr !== order.grandTotal) return null;
  const row = plan.reservation;
  await tx.$executeRaw`
    INSERT INTO "LoyaltyRedemptionPolicySnapshot" ("revision", "termsDigest", "irrPerPoint",
       "minimumPoints", "maximumDiscountIrr", "maximumDiscountBps")
    VALUES (${policy.revision}, ${row.termsDigest}, ${policy.irrPerPoint},
      ${policy.minimumPoints}, ${policy.maximumDiscountIrr}, ${policy.maximumDiscountBps})
    ON CONFLICT ("revision") DO NOTHING`;
  const [{ exists }] = await tx.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "LoyaltyRedemptionPolicySnapshot" p
      WHERE p.revision = ${policy.revision} AND p."termsDigest" = ${row.termsDigest}) AS exists`;
  if (!exists) return null;
  await tx.$executeRaw`
    INSERT INTO "LoyaltyRedemptionReservation" ("orderId", "customerId", "checkoutFingerprint", "policyRevision",
      "termsDigest", "irrPerPoint", points, "eligibleGoodsIrr", "payableBeforeLoyaltyIrr", "discountIrr", "paymentIrr")
    VALUES (${row.orderId}, ${row.customerId}, ${row.checkoutFingerprint}, ${row.policyRevision}, ${row.termsDigest},
      ${row.irrPerPoint}, ${row.points}, ${input.eligibleGoodsIrr}, ${input.payableBeforeLoyaltyIrr},
      ${row.discountIrr}, ${row.paymentIrr})`;
  return row;
}

type SettleCommand = OrderRef & (
  | Readonly<{ kind: 'VERIFIED_PAYMENT'; paymentId: string }>
  | Readonly<{ kind: 'RELEASE'; reason: 'CANCELLED' | 'EXPIRED' }>
);

/**
 * Resolve a previously created reservation, even if new reservations are now
 * disabled. A missing row means a legacy order; conflicting stored evidence
 * fails closed and must not be interpreted as permission to hide gateway money.
 */
export async function settleLoyaltyForOrderIn(tx: Tx, command: SettleCommand) {
  const order = await lock(tx, command);
  if (!order) return null;
  const prior = await stored(tx, command.orderId);
  if (!prior) return { effect: 'NO_RESERVATION' as const };
  const row = snapshot(prior);
  if (row.paymentIrr !== order.grandTotal) return null;
  let transition;
  if (command.kind === 'RELEASE') {
    if (order.status !== 'CANCELLED') return null;
    const [{ exists }] = await tx.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM "OrderTransition" t WHERE t."orderId" = ${row.orderId}
        AND t."from" = 'PENDING_PAYMENT' AND t."to" = 'CANCELLED'
        AND ((${command.reason} = 'EXPIRED' AND t.reason = 'RESERVATION_EXPIRED')
          OR (${command.reason} = 'CANCELLED' AND t.reason IN ('CUSTOMER_CANCELLED','STAFF_CANCELLED')))) AS exists`;
    if (!exists) return null;
    transition = applyLoyaltyReservationEvidence(row, { ...command, orderStatus: order.status });
  } else {
    if (order.status !== 'PAID' && order.status !== 'CANCELLED') return null;
    const dedup = order.status === 'PAID' ? 'payment-verified:' : 'payment-verified-after-cancelled:';
    const topic = order.status === 'PAID' ? 'PAYMENT_VERIFIED' : 'PAYMENT_VERIFIED_AFTER_CANCELLED';
    const [payment] = await tx.$queryRaw<{ id: string; status: string; amount: bigint; gatewayEnvironment: string;
      referenceId: string | null; authority: string | null }[]>`
      SELECT p.id, p.status::text, p.amount, p."gatewayEnvironment", p."referenceId", p.authority
      FROM "Payment" p JOIN "OutboxEvent" e ON e."deduplicationKey" = ${dedup + command.paymentId}
        AND e."aggregateType" = 'payment' AND e."aggregateId" = p.id AND e.topic = ${topic}
      WHERE p.id = ${command.paymentId} AND p."orderId" = ${command.orderId}`;
    if (!payment || payment.status !== 'PAID' || payment.gatewayEnvironment !== 'live' ||
        !payment.referenceId || !payment.authority) return null;
    transition = applyLoyaltyReservationEvidence(row, { ...command, orderStatus: order.status,
      paymentStatus: payment.status, gatewayEnvironment: payment.gatewayEnvironment, paymentIrr: payment.amount,
      referenceId: payment.referenceId, authority: payment.authority });
  }
  if (!transition) return null;
  let changed: number;
  if (transition.effect === 'CONSUME' && transition.reservation.state === 'CONSUMED') {
    changed = await tx.$executeRaw`
      UPDATE "LoyaltyRedemptionReservation" SET state = 'CONSUMED', "paymentId" = ${transition.reservation.paymentId},
        "terminalAt" = CURRENT_TIMESTAMP WHERE "orderId" = ${row.orderId} AND state = 'RESERVED'`;
  } else if (transition.effect === 'RELEASE' && transition.reservation.state === 'RELEASED') {
    changed = await tx.$executeRaw`
      UPDATE "LoyaltyRedemptionReservation" SET state = 'RELEASED',
        "releaseReason" = ${transition.reservation.releaseReason}::"LoyaltyReservationReleaseReason",
        "terminalAt" = CURRENT_TIMESTAMP WHERE "orderId" = ${row.orderId} AND state = 'RESERVED'`;
  } else {
    return transition;
  }
  if (changed !== 1) throw new Error('Loyalty reservation transition contention.');
  return transition;
}
