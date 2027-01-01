import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type InvoiceNoteCorrection } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { invoiceDraftId, invoiceDraftText, invoiceDraftVersion } from './invoice-draft.validation';
import { invoiceInvalid } from './invoice-policy.validation';

type NoteInput = { expectedVersion: number; note: string; reason: string };

export function receipt(row: InvoiceNoteCorrection, replayed: boolean) {
  return {
    documentId: row.documentId, version: row.version, number: row.number,
    note: row.note, reason: row.reason, actorId: row.actorId,
    issuedAt: row.issuedAt.toISOString(), delta: { amount: row.deltaIrr.toString(), currency: 'IRR' }, replayed,
  };
}

export async function issueNoteCorrection(
  prisma: PrismaService, audit: AuditLogService, actorId: string, requestId: string,
  documentId: string, input: NoteInput, key: string,
) {
  invoiceDraftId(documentId);
  const version = invoiceDraftVersion(input.expectedVersion) + 1;
  const note = invoiceDraftText(input.note);
  const reason = invoiceDraftText(input.reason);
  if (!note || !reason || !requestId.trim() || requestId.length > 100) throw invoiceInvalid('Tracked note and reason required.');
  const keyHash = createHash('sha256').update(normalizeIdempotencyKey(key)).digest('hex');

  // Read committed gives the waiter a fresh view of the winner after the original row lock.
  return prisma.$transaction(async tx => {
    const [sale] = await tx.$queryRaw<{ number: string; note: string | null }[]>`
      SELECT "number", "snapshot"->>'note' AS note FROM "InvoiceDocument" WHERE "id" = ${documentId} FOR UPDATE`;
    if (!sale) throw new NotFoundException({ code: 'INVOICE_DOCUMENT_NOT_FOUND', message: 'Original invoice required.' });
    const prior = await tx.invoiceNoteCorrection.findUnique({
      where: { documentId_actorId_keyHash: { documentId, actorId, keyHash } },
    });
    if (prior) {
      if (prior.version !== version || prior.note !== note || prior.reason !== reason) {
        throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'Correction retry changed.' });
      }
      return receipt(prior, true);
    }
    const latest = await tx.invoiceNoteCorrection.findFirst({ where: { documentId }, orderBy: { version: 'desc' } });
    if ((latest?.version ?? 0) !== input.expectedVersion) {
      throw new ConflictException({ code: 'STALE_VERSION', message: 'Review the latest correction.' });
    }
    if ((latest?.note ?? sale.note) === note) throw invoiceInvalid('The note must change.');
    const number = sale.number + '-N' + version;
    const row = await tx.invoiceNoteCorrection.create({
      data: { documentId, version, number, actorId, requestId, keyHash, reason, note },
    });
    await audit.record({ actorId, requestId, action: 'invoice.note.corrected', entityType: 'invoice_note_correction',
      entityId: number, metadata: { documentId, version } }, tx);
    return receipt(row, false);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
