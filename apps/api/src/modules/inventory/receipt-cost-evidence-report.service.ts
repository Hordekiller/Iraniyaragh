import { BadRequestException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReceiptEvidencePage } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { currentCostBlockers, hasReceiptEvidencePermissions, isValidReceiptEvidencePageQuery, readReceiptEvidencePage } from './receipt-cost-evidence-page';

export type ReceiptEvidenceReportInput = { warehouseId: string; variantId: string; locationId?: string;
  from: string; toExclusive: string; limit?: string; offset?: string };

@Injectable()
export class ReceiptCostEvidenceReportService {
  constructor(@Inject(PrismaService) private readonly database: PrismaService) {}

  async read(principal: AuthPrincipalContext, input: ReceiptEvidenceReportInput): Promise<ReceiptEvidencePage> {
    // AuthGuard currently supports one permission per handler; enforce the full
    // conjunction here before even opening a database transaction.
    if (!hasReceiptEvidencePermissions(principal)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'The current principal lacks the required permissions.' });
    }
    const from = new Date(input.from);
    const toExclusive = new Date(input.toExclusive);
    const query = { warehouseId: input.warehouseId, variantId: input.variantId, locationId: input.locationId,
      from, toExclusive, limit: Number(input.limit ?? '50'), offset: Number(input.offset ?? '0') };
    if (!isValidReceiptEvidencePageQuery(query) || from.toISOString() !== input.from ||
      toExclusive.toISOString() !== input.toExclusive ||
      (input.limit !== undefined && String(query.limit) !== input.limit) ||
      (input.offset !== undefined && String(query.offset) !== input.offset)) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A valid bounded receipt evidence scope is required.' });
    }
    try {
      return await this.database.$transaction(async tx => ({
        ...await readReceiptEvidencePage(tx, principal, query), currentCostBlockers: await currentCostBlockers(tx, query),
      }),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5000, maxWait: 2000 });
    } catch {
      throw new ServiceUnavailableException({ code: 'RECEIPT_EVIDENCE_UNAVAILABLE', message: 'Receipt evidence could not be read.' });
    }
  }
}
