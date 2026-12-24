import { HttpException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { requireShippingObservationPolicy, observationReportInput, SHIPPING_FINANCIAL_OBSERVATION_POLICY } from './shipping-financial-observation.validation';

// All totals are PostgreSQL numeric aggregations serialized as decimal strings,
// never JS Number. Latest per order, never sum all append-only revisions.
type ReportCounts = {
  cohortOrderCount: string; unmeasuredOrders: string; measuredWithoutCurrentAttestation: string;
  attestedOrders: string; latestObservedOrders: string; currentDocumentObservedOrders: string;
  historicalOrSupersededObservedOrders: string; observedEstimatedShippingRial: string;
  observedShippingDiscountRial: string; observedCustomerCollectedShippingRial: string;
  observedActualShippingCostRial: string; observedGrossVarianceRial: string;
  observedMerchantFundingBeforeSettlementRial: string; observedCustomerCollectedOverActualCostRial: string;
};
@Injectable()
export class ShippingFinancialObservationReportService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SHIPPING_FINANCIAL_OBSERVATION_POLICY) private readonly runtimePolicy: unknown) {}
  async report(raw: unknown) {
    const policy = requireShippingObservationPolicy(this.runtimePolicy);
    const { from, toExclusive } = observationReportInput(raw);
    try {
      const counts = await this.prisma.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const rows = await tx.$queryRaw<ReportCounts[]>`
          WITH cohort AS (
            SELECT o."id",o."version" FROM "Order" o JOIN "Fulfillment" f ON f."orderId"=o."id"
            WHERE o."createdAt">=${from.toISOString().slice(0,10)}::date AND o."createdAt"<${toExclusive.toISOString().slice(0,10)}::date AND o."status"='PAID'
              AND f."status" IN ('READY_TO_SHIP','SHIPPED','DELIVERED')
          ), latest AS (
            SELECT o."id", e."id" AS evidence_id, r."id" AS review_id, r."status" AS review_status,
              x."id" AS observation_id, x."estimatedShippingRial",x."shippingDiscountRial",x."customerCollectedShippingRial",
              x."actualShippingCostRial",x."grossVarianceRial",x."merchantFundingBeforeSettlementRial",x."customerCollectedOverActualCostRial",
              COALESCE(x."costEvidenceRevisionId"=e."id" AND x."costEvidenceReviewId"=r."id" AND
                r."status"='STAFF_DOCUMENTS_ATTESTED' AND x."sourceOrderVersion"=o."version", false) AS current_documents
            FROM cohort o
            LEFT JOIN LATERAL (SELECT "id" FROM "ShippingCostEvidenceRevision" WHERE "orderId"=o."id" ORDER BY "revision" DESC LIMIT 1) e ON true
            LEFT JOIN LATERAL (SELECT "id","status" FROM "ShippingCostEvidenceReview" WHERE "evidenceRevisionId"=e."id" ORDER BY "revision" DESC LIMIT 1) r ON true
            LEFT JOIN LATERAL (SELECT * FROM "ShippingReconciliationRevision" WHERE "orderId"=o."id" ORDER BY "revision" DESC LIMIT 1) x
              ON x."sourceGatewayEnvironment"=${policy.gatewayEnvironment}
          )
          SELECT count(*)::text AS "cohortOrderCount",
            count(*) FILTER (WHERE evidence_id IS NULL)::text AS "unmeasuredOrders",
            count(*) FILTER (WHERE evidence_id IS NOT NULL AND review_status IS DISTINCT FROM 'STAFF_DOCUMENTS_ATTESTED')::text AS "measuredWithoutCurrentAttestation",
            count(*) FILTER (WHERE review_status='STAFF_DOCUMENTS_ATTESTED')::text AS "attestedOrders",
            count(observation_id)::text AS "latestObservedOrders",
            count(*) FILTER (WHERE observation_id IS NOT NULL AND current_documents)::text AS "currentDocumentObservedOrders",
            count(*) FILTER (WHERE observation_id IS NOT NULL AND NOT current_documents)::text AS "historicalOrSupersededObservedOrders",
            COALESCE(sum("estimatedShippingRial"),0)::text AS "observedEstimatedShippingRial",
            COALESCE(sum("shippingDiscountRial"),0)::text AS "observedShippingDiscountRial",
            COALESCE(sum("customerCollectedShippingRial"),0)::text AS "observedCustomerCollectedShippingRial",
            COALESCE(sum("actualShippingCostRial"),0)::text AS "observedActualShippingCostRial",
            COALESCE(sum("grossVarianceRial"),0)::text AS "observedGrossVarianceRial",
            COALESCE(sum("merchantFundingBeforeSettlementRial"),0)::text AS "observedMerchantFundingBeforeSettlementRial",
            COALESCE(sum("customerCollectedOverActualCostRial"),0)::text AS "observedCustomerCollectedOverActualCostRial"
          FROM latest`;
        if (rows.length !== 1) throw new Error('Missing aggregate result');
        return rows[0];
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5000, maxWait: 2000 });
      return { data: { from: from.toISOString(), toExclusive: toExclusive.toISOString(), gatewayEnvironment: policy.gatewayEnvironment,
        cohort: 'PAID_PREPARED_ORDER_CREATION_UTC' as const,
        amountBasis: 'LATEST_HISTORICAL_OBSERVATION_PER_ORDER' as const,
        // Current-document linkage is not current eligibility/payment/provider verification.
        providerVerified: false as const, financialAdjustmentAuthorized: false as const, counts } };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new InternalServerErrorException({ code: 'SHIPPING_REPORT_UNAVAILABLE', message: 'Documentary shipping report could not be confirmed.' });
    }
  }
}
