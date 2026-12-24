import { ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, type ShippingPackageRevision } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { ShippingPackageDetail, ShippingPackageDraftInput, ShippingPackageRecord, ShippingPackageRevisionStatus, ShippingPackageStatusInput } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { RedactedLogger } from '../../common/redacted-logger';
import { packageCode, packageDraftInput, packageListInput, packageStatusInput } from './shipping-package-catalog.validation';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const unavailable = () => new InternalServerErrorException({ code: 'SHIPPING_PACKAGE_UNAVAILABLE', message: 'Packaging configuration could not be confirmed; retry the same tracked request.' });
function measurements(row: ShippingPackageRevision) {
  return { title: row.title, emptyWeightGrams: row.emptyWeightGrams, innerLengthMm: row.innerLengthMm, innerWidthMm: row.innerWidthMm, innerHeightMm: row.innerHeightMm,
    outerLengthMm: row.outerLengthMm, outerWidthMm: row.outerWidthMm, outerHeightMm: row.outerHeightMm, maxGrossWeightGrams: row.maxGrossWeightGrams,
    allowedClasses: row.allowedClasses, protectsFragile: row.protectsFragile, costRial: row.costRial, measuredAt: row.measuredAt };
}
export function packageView(row: ShippingPackageRevision): ShippingPackageRecord {
  return { ...measurements(row), id: row.id, code: row.code, revision: row.revision, status: row.status,
    costRial: row.costRial?.toString() ?? null, measuredAt: row.measuredAt.toISOString(), createdAt: row.createdAt.toISOString(),
    physicalApproved: row.status === 'APPROVED', costKnown: row.costRial !== null, quoteEligible: false };
}

function packageDetail(row: ShippingPackageRevision, evidence: { costEvidenceReference: string | null } | null): ShippingPackageDetail {
  return { ...packageView(row), evidenceTracked: evidence !== null, costEvidenceReference: evidence?.costEvidenceReference ?? null, recordedReason: row.reason, recordedActorId: row.actorId };
}

@Injectable()
export class ShippingPackageCatalogService {
  constructor(@Inject(PrismaService) private readonly database: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService) {}

  async list(raw: unknown) {
    const { afterCode, limit } = packageListInput(raw);
    try {
      // DISTINCT ON selects the latest revision first, never filters by status.
      // Existing (code, revision) unique index plus cursor/limit bounds memory and avoids OFFSET.
      const rows = await this.database.$queryRaw<ShippingPackageRevision[]>`
        SELECT DISTINCT ON ("code") * FROM "ShippingPackageRevision"
        WHERE (${afterCode}::text IS NULL OR "code" > ${afterCode}::text)
        ORDER BY "code" ASC, "revision" DESC LIMIT ${limit + 1}`;
      const items = rows.slice(0, limit).map(packageView);
      return { items, nextAfterCode: rows.length > limit ? items[items.length - 1].code : null };
    } catch (cause) { return this.fail(cause); }
  }
  async read(codeValue: unknown) {
    const code = packageCode(codeValue);
    try {
      const row = await this.database.shippingPackageRevision.findFirst({ where: { code }, orderBy: { revision: 'desc' }, include: { command: true } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Package code does not exist.' });
      return packageDetail(row, row.command);
    } catch (cause) { return this.fail(cause); }
  }
  draft(actorId: string, requestId: string, codeValue: unknown, raw: unknown, key: string) {
    return this.append(actorId, requestId, packageCode(codeValue), 'DRAFT', packageDraftInput(raw), key);
  }
  approve(actorId: string, requestId: string, codeValue: unknown, raw: unknown, key: string) {
    return this.append(actorId, requestId, packageCode(codeValue), 'APPROVED', packageStatusInput(raw), key);
  }
  retire(actorId: string, requestId: string, codeValue: unknown, raw: unknown, key: string) {
    return this.append(actorId, requestId, packageCode(codeValue), 'RETIRED', packageStatusInput(raw), key);
  }
  private async append(actorId: string, requestId: string, code: string, status: ShippingPackageRevisionStatus, input: ShippingPackageDraftInput | ShippingPackageStatusInput, key: string) {
    if (!actorId || typeof requestId !== 'string' || !requestId.trim() || requestId.length > 100 || requestId === 'no-request-id') throw unavailable();
    const keyHash = digest(normalizeIdempotencyKey(key));
    const payloadHash = digest(JSON.stringify([code, status, input]));
    try {
      const revision = await withSerializableRetry({ isContention: isPrismaTransactionConflict,
        conflictMessage: 'Package catalog changed concurrently; reload its current revision.',
        operation: () => this.database.$transaction(async tx => {
          const [hi, lo] = advisoryLockIdKey('shipping-package', code);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int, ${lo}::int)`;
          const replay = await tx.shippingPackageCommand.findUnique({ where: { actorId_keyHash: { actorId, keyHash } }, include: { revision: true } });
          if (replay) {
            if (replay.payloadHash !== payloadHash) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This retry key belongs to a different package command.' });
            return replay.revision;
          }
          const head = await tx.shippingPackageRevision.findFirst({ where: { code }, orderBy: { revision: 'desc' }, include: { command: true } });
          if ((head?.revision ?? null) !== input.expectedRevision) throw new ConflictException({ code: 'STALE_VERSION', message: 'Review the latest package revision before submitting.' });
          let data: ReturnType<typeof measurements>;
          let costEvidenceReference: string | null;
          if ('title' in input && status === 'DRAFT') {
            const { costRial, measuredAt, title, emptyWeightGrams, innerLengthMm, innerWidthMm, innerHeightMm, outerLengthMm, outerWidthMm, outerHeightMm, maxGrossWeightGrams, allowedClasses, protectsFragile } = input;
            data = { title, emptyWeightGrams, innerLengthMm, innerWidthMm, innerHeightMm, outerLengthMm, outerWidthMm, outerHeightMm, maxGrossWeightGrams, allowedClasses, protectsFragile, costRial: costRial === null ? null : BigInt(costRial), measuredAt: new Date(measuredAt) };
            costEvidenceReference = input.costEvidenceReference;
          } else {
            if (!head || !head.command || (status === 'APPROVED' && head.status !== 'DRAFT') || (status === 'RETIRED' && head.status === 'RETIRED') || status === 'DRAFT') throw new ConflictException({ code: 'CONFLICT', message: 'A reviewed package revision with tracked evidence is required for this transition.' });
            data = measurements(head);
            costEvidenceReference = head.command.costEvidenceReference;
            if ((head.costRial === null) !== (costEvidenceReference === null)) throw new ConflictException({ code: 'CONFLICT', message: 'The current package cost provenance cannot be confirmed.' });
          }
          const next = await tx.shippingPackageRevision.create({ data: { ...data, code, status, revision: (head?.revision ?? 0) + 1, reason: input.reason, actorId, requestId } });
          await tx.shippingPackageCommand.create({ data: { actorId, keyHash, payloadHash, revisionId: next.id, costEvidenceReference } });
          const before = head ? packageView(head) : undefined;
          const after = packageView(next);
          await this.audit.record({ action: `shipping.package.${status.toLowerCase()}`, entityType: 'shipping_package', entityId: next.id, actorId, requestId,
            before, after, metadata: { reasonRecorded: true, costEvidenceRecorded: costEvidenceReference !== null, sourceRevisionId: head?.id ?? null } }, tx);
          return next;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 }),
      });
      return packageView(revision);
    } catch (cause) { return this.fail(cause); }
  }
  private fail(cause: unknown): never {
    if (cause instanceof HttpException) throw cause;
    new RedactedLogger().event('error', { event: 'shipping.package.unavailable', outcome: 'unknown', errorCode: 'SHIPPING_PACKAGE_UNAVAILABLE' });
    throw unavailable();
  }
}
