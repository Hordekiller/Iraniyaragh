import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { ShippingCostEvidenceService } from './shipping-cost-evidence.service';
import { evidenceSchemas } from './shipping-cost-evidence.openapi';

@ApiTags('shipping-measurement')
@ApiBearerAuth('access-token')
@Controller({ path: 'orders/admin/:id/shipping-measurements', version: '1' })
@RequireAuthentication('STAFF_MFA')
@ApiResponse({ status: 400, schema: evidenceSchemas.error })
@ApiResponse({ status: 401, schema: evidenceSchemas.error })
@ApiResponse({ status: 403, schema: evidenceSchemas.error })
@ApiResponse({ status: 404, schema: evidenceSchemas.error })
@ApiResponse({ status: 500, schema: evidenceSchemas.error })
@ApiParam({ name: 'id', type: String })
export class ShippingCostEvidenceController {
  constructor(@Inject(ShippingCostEvidenceService) private readonly evidence: ShippingCostEvidenceService) {}
  @Get() @Header('Cache-Control', 'no-store') @RequirePermission('shipments.read')
  @ApiOperation({ summary: 'List immutable recorded measurement summaries for one order' })
  @ApiQuery({ name: 'beforeRevision', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  @ApiOkResponse({ schema: evidenceSchemas.list })
  list(@Param('id') id: string, @Query() query: unknown) { return this.evidence.list(id, query); }

  @Get(':revision') @Header('Cache-Control', 'no-store') @RequirePermission('shipments.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Read private recorded measurement and receipt references; not externally verified' })
  @ApiParam({ name: 'revision', schema: { type: 'integer', minimum: 1 } })
  @ApiOkResponse({ schema: evidenceSchemas.detail })
  read(@Param('id') id: string, @Param('revision') revision: string) { return this.evidence.read(id, revision); }

  @Post() @HttpCode(200) @Header('Cache-Control', 'no-store') @RequirePermission('shipments.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Append physical measurement and staff-reported actual expense evidence; no financial adjustment' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: evidenceSchemas.input })
  @ApiOkResponse({ schema: evidenceSchemas.command })
  @ApiResponse({ status: 409, schema: evidenceSchemas.error })
  record(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('id') id: string, @Headers('idempotency-key') key: string | undefined, @Body() input: unknown) {
    return this.evidence.record(id, input, { actorId: principal.userId, requestId: getRequestId(), idempotencyKey: normalizeIdempotencyKey(key) });
  }
}
