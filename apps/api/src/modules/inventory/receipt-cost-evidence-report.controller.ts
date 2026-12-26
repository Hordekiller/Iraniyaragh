import type { CostBlocker } from '@iranyaragh/contracts';
import { Controller, Get, Header, Inject, Query, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';
import { InventoryMovementType } from '@prisma/client';
import type { ReceiptEvidencePageResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { ReceiptCostEvidenceReportService, type ReceiptEvidenceReportInput } from './receipt-cost-evidence-report.service';

const COST_BLOCKERS = ['LOCATION_REQUIRED', 'METHOD_REQUIRED', 'BALANCE_REQUIRED', 'HISTORY_LIMIT',
  'OPENING_REQUIRED', 'ORDER_AMBIGUOUS', 'QUANTITY_MISMATCH', 'RECEIPT_REQUIRED', 'SALE_COST_REQUIRED',
  'ATTRIBUTION_REQUIRED', 'POSTING_CONTROLS_REQUIRED'] as const satisfies readonly CostBlocker[];

const ID = /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z(?![\s\S])/u;
const UNSIGNED = /^(0|[1-9]\d{0,4})(?![\s\S])/u;
class ReceiptEvidenceQueryDto implements ReceiptEvidenceReportInput {
  @IsString() @Matches(ID) warehouseId!: string;
  @IsString() @Matches(ID) variantId!: string;
  @IsOptional() @IsString() @Matches(ID) locationId?: string;
  @IsString() @Matches(TIMESTAMP) from!: string;
  @IsString() @Matches(TIMESTAMP) toExclusive!: string;
  @IsOptional() @IsString() @Matches(UNSIGNED) limit?: string;
  @IsOptional() @IsString() @Matches(UNSIGNED) offset?: string;
}
const idSchema = { type: 'string', minLength: 1, maxLength: 128 };
const timestamp = { type: 'string', format: 'date-time' };
const count = { type: 'integer', minimum: 0, maximum: 100 };
const reason = { type: 'string', nullable: true, enum: ['NON_PURCHASE_RECEIPT','MISSING_RECEIPT_LINE','INCONSISTENT_RECEIPT','INVALID_COST', null] };

@ApiTags('inventory-receipt-evidence')
@ApiBearerAuth('access-token')
@Controller({ path: 'inventory/receipt-cost-evidence', version: '1' })
@RequireAuthentication('STAFF_MFA')
@RequirePermission('reports.read')
export class ReceiptCostEvidenceReportController {
  constructor(@Inject(ReceiptCostEvidenceReportService) private readonly service: ReceiptCostEvidenceReportService) {}

  @Get() @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read a bounded page of purchase receipt provenance; valuation remains disabled',
    description: 'Requires an authenticated staff session with multifactor authentication and all three report, inventory and pricing read privileges. Page counts are not total coverage; no money, supplier, customer or order information is disclosed.' })
  @ApiQuery({ name: 'warehouseId', required: true, schema: idSchema })
  @ApiQuery({ name: 'variantId', required: true, schema: idSchema })
  @ApiQuery({ name: 'locationId', required: false, schema: idSchema })
  @ApiQuery({ name: 'from', required: true, schema: timestamp, description: 'Inclusive canonical UTC ISO timestamp with milliseconds' })
  @ApiQuery({ name: 'toExclusive', required: true, schema: timestamp, description: 'Exclusive canonical UTC ISO timestamp; at most 31 days after from' })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } })
  @ApiQuery({ name: 'offset', required: false, schema: { type: 'integer', minimum: 0, maximum: 50000, default: 0 } })
  @ApiResponse({ status: 400, description: 'Invalid or unbounded scope' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Current staff authentication and required read privileges are required' })
  @ApiResponse({ status: 503, description: 'Evidence temporarily unavailable' })
  @ApiOkResponse({ schema: { type: 'object', required: ['data'], properties: { data: {
    type: 'object', required: ['valuationEnabled','source','scope','offset','limit','hasMore','recordedPageCount','evidenceRequiredPageCount','items'],
    properties: {
      currentCostBlockers: { type: 'array', items: { type: 'string', enum: [...COST_BLOCKERS] } },
      valuationEnabled: { type: 'boolean', enum: [false] }, source: { type: 'string', enum: ['INVENTORY_MOVEMENT_RECEIPT_EVIDENCE'] },
      scope: { type: 'object', required: ['warehouseId','variantId','locationId','from','toExclusive'],
        properties: { warehouseId: idSchema, variantId: idSchema, locationId: { ...idSchema, nullable: true }, from: timestamp, toExclusive: timestamp } },
      offset: { type: 'integer', minimum: 0, maximum: 50000 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
      hasMore: { type: 'boolean' }, recordedPageCount: count, evidenceRequiredPageCount: count,
      items: { type: 'array', maxItems: 100, items: { type: 'object', required: ['movementId','movementType','createdAt','status','reason'],
        properties: { movementId: idSchema, movementType: { type: 'string', enum: Object.values(InventoryMovementType) }, createdAt: timestamp,
          status: { type: 'string', enum: ['PURCHASE_RECEIPT_COST_RECORDED','EVIDENCE_REQUIRED'] }, reason } } },
    },
  } } } })
  async read(@CurrentPrincipal() principal: AuthPrincipalContext,
    @Query(new ValidationPipe({ expectedType: ReceiptEvidenceQueryDto, transform: true, whitelist: true, forbidNonWhitelisted: true }))
    query: ReceiptEvidenceQueryDto): Promise<ReceiptEvidencePageResponse> {
    return { data: await this.service.read(principal, query) };
  }
}
