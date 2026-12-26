import { customerOptions, tierSettings, digest, validateTerms } from './percent-redemption';
import { balanceTier } from './loyalty-readiness';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { LoyaltyPolicy, Prisma } from '@prisma/client';
import type { LoyaltyAccountView, LoyaltyPolicyView, UpdateLoyaltyPolicy } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';

const limit = 9_223_372_036_854_775_807n;
const invalid = (message: string) => new BadRequestException({ code: 'VALIDATION_ERROR', message });
const conflict = (message: string) => new ConflictException({ code: 'CONFLICT', message });
const missing = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Referral or customer unavailable.' });

function positiveMoney(value: unknown): bigint | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/u.test(value) || BigInt(value) > limit) throw invalid('Amount must be integer IRR.');
  return BigInt(value);
}

function view(row: LoyaltyPolicy | null): LoyaltyPolicyView {
  return { version: row?.version ?? 0, purchaseUnitIrr: row?.purchaseUnitIrr?.toString() ?? null,
    referralBonus: row?.referralBonus ?? null, referralFloorIrr: row?.referralFloorIrr?.toString() ?? null };
}

@Injectable()
export class LoyaltyService {
  constructor(private readonly db: PrismaService, private readonly records: CatalogIdempotencyService, private readonly audit: AuditLogService) {}

  private latest(db: Prisma.TransactionClient) {
    return db.loyaltyPolicy.findFirst({ orderBy: { version: 'desc' } });
  }

  options(userId: string, quoteId?: string) {
    return this.db.$transaction(tx => customerOptions(tx, userId, quoteId), { isolationLevel: 'RepeatableRead' });
  }

  redemptionSettings() { return tierSettings(this.db); }

  approveTiers(actorId: string, key: string, input: { expectedVersion: number; terms: unknown }) {
    if (!input || Object.keys(input).length !== 2 || !Number.isSafeInteger(input.expectedVersion)) throw invalid('Expected revision required.');
    const terms = validateTerms(input.terms);
    return this.records.run({ actorId, scope: 'loyalty.approveTiers', key, payload: { expectedVersion: input.expectedVersion, terms }, execute: async tx => {
      const current = await tierSettings(tx);
      const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Reload redemption tiers.' });
      if (current.version !== input.expectedVersion) throw stale();
      const version = current.version + 1;
      const hash = digest(terms);
      const written = await tx.loyaltyTierRevision.createMany({ data: { version, terms, digest: hash, actorId }, skipDuplicates: true });
      if (!written.count) throw stale();
      await this.audit.record({ actorId, requestId: getRequestId(), action: 'loyalty.tiers.approved',
        entityType: 'LoyaltyTierRevision', entityId: String(version), after: { version, enabled: terms.enabled, digest: hash } }, tx);
      return { response: await tierSettings(tx) };
    } });
  }

  async policy() { return view(await this.latest(this.db)); }

  updatePolicy(actorId: string, key: string, input: UpdateLoyaltyPolicy) {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 4 ||
        !Number.isInteger(input.expectedVersion) || input.expectedVersion < 0 || input.expectedVersion >= 2_147_483_647) throw invalid('A current rule version is required.');
    const purchaseUnitIrr = positiveMoney(input.purchaseUnitIrr);
    const referralFloorIrr = positiveMoney(input.referralFloorIrr);
    const referralBonus = input.referralBonus;
    if ((referralBonus === null) !== (referralFloorIrr === null) ||
      (referralBonus !== null && (!Number.isInteger(referralBonus) || referralBonus < 1 || referralBonus > 2_147_483_647))) {
      throw invalid('Referral requires both a purchase threshold and the bonus points.');
    }
    return this.records.run({ actorId, scope: 'loyalty.updatePolicy', key, payload: input, execute: async tx => {
      const current = view(await this.latest(tx));
      const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Reload the current loyalty rules.' });
      if (input.expectedVersion !== current.version) throw stale();
      const version = current.version + 1;
      const { count } = await tx.loyaltyPolicy.createMany({ data: { version, purchaseUnitIrr, referralBonus, referralFloorIrr }, skipDuplicates: true });
      if (count !== 1) throw stale();
      const response = view(await this.latest(tx));
      await this.audit.record({ actorId, requestId: getRequestId(), action: 'loyalty.policy.updated',
        entityType: 'LoyaltyPolicy', entityId: String(version), before: current, after: response }, tx);
      return { response };
    } });
  }

  private async owner(db: Prisma.TransactionClient, userId: string) {
    const customer = await db.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { id: true } });
    if (!customer) throw missing();
    return customer.id;
  }

  async account(userId: string): Promise<LoyaltyAccountView> {
    return this.db.$transaction(async tx => {
      const customerId = await this.owner(tx, userId);
      const [policy, invite, referral, totals, recent] = await Promise.all([
        this.latest(tx),
        tx.loyaltyInvite.findUnique({ where: { customerId }, select: { code: true } }),
        tx.loyaltyReferral.findUnique({ where: { customerId }, select: { customerId: true } }),
        tx.$queryRaw<{ points: string }[]>`SELECT (
          COALESCE((SELECT SUM(points) FROM "LoyaltyEntry" WHERE "customerId" = ${customerId}), 0)
          - COALESCE((SELECT SUM(points) FROM "LoyaltyRedemptionReservation"
              WHERE "customerId" = ${customerId} AND state IN ('RESERVED', 'CONSUMED')), 0)
        )::text AS points`,
        tx.loyaltyEntry.findMany({ where: { customerId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30 }),
      ]);
      const { purchaseUnitIrr, referralBonus, referralFloorIrr } = view(policy);
      const balance = totals[0]?.points ?? '0';
      return { rules: { purchaseUnitIrr, referralBonus, referralFloorIrr }, balance, displayTier: balanceTier(balance),
        inviteCode: invite?.code ?? null, referralRegistered: Boolean(referral),
        recent: recent.map(row => ({ id: row.id, kind: row.kind, points: row.points.toString(), createdAt: row.createdAt.toISOString() })) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  makeInvite(userId: string, key: string) {
    return this.records.run({ actorId: userId, scope: 'loyalty.makeInvite', key, payload: {}, execute: async tx => {
      const customerId = await this.owner(tx, userId);
      if (!(await this.latest(tx))?.referralBonus) throw conflict('Referrals are paused.');
      const invite = await tx.loyaltyInvite.upsert({ where: { customerId }, update: {},
        create: { customerId, code: randomBytes(16).toString('hex') }, select: { code: true } });
      return { response: { code: invite.code } };
    } });
  }

  attachInvite(userId: string, key: string, raw: unknown) {
    const code = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!/^[a-f0-9]{32}$/u.test(code)) throw invalid('Referral code is invalid.');
    return this.records.run({ actorId: userId, scope: 'loyalty.attachInvite', key, payload: { code }, execute: async tx => {
      const customerId = await this.owner(tx, userId);
      const latest = await this.latest(tx);
      if (!latest?.referralBonus) throw conflict('Referrals are paused.');
      const inviter = await tx.loyaltyInvite.findUnique({ where: { code }, select: {
        customerId: true, customer: { select: { status: true } },
      } });
      if (!inviter || inviter.customerId === customerId || inviter.customer.status !== 'ACTIVE') throw missing();
      const existing = await tx.loyaltyReferral.findUnique({ where: { customerId }, select: { inviterId: true } });
      if (existing?.inviterId === inviter.customerId) return { response: { registered: true } };
      if (existing || await tx.order.findFirst({ where: { customerId }, select: { id: true } })) {
        throw conflict('A referral may be assigned once, before the first order.');
      }
      const record = await tx.loyaltyReferral.createMany({ data: { customerId, inviterId: inviter.customerId, policyVersion: latest.version }, skipDuplicates: true });
      if (!record.count) throw conflict('A referral was registered concurrently.');
      return { response: { registered: true } };
    } });
  }
}
