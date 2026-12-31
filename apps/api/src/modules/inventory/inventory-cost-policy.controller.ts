import { Body, Controller, Get, Header, Headers, Inject, Post, HttpCode, Put, Query, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { InventoryCostPolicyResponse, InventoryCostCoverageResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';
import { InventoryCostPolicyDto } from './inventory-cost-policy.validation';
import { costPolicySchemas } from './inventory-cost-policy.openapi';

@ApiTags('inventory-cost-policy') @ApiBearerAuth('access-token')
@Controller({ path: 'settings/admin/inventory-cost-policy', version: '1' })
@RequireAuthentication('STAFF_MFA') @RequirePermission('settings.manage')
@ApiResponse({ status: 401, schema: costPolicySchemas.unauthorized }) @ApiResponse({ status: 403, schema: costPolicySchemas.forbidden })
@ApiResponse({ status: 500, schema: costPolicySchemas.unavailable })
export class InventoryCostPolicyController {
  constructor(@Inject(InventoryCostPolicyService) private readonly policy: InventoryCostPolicyService) {}
  @Get() @Header('Cache-Control', 'no-store') @ApiOperation({ summary: 'Read selected inventory cost method; valuation remains disabled pending cost ledger acceptance' })
  @ApiOkResponse({ schema: costPolicySchemas.response })
  async read(): Promise<InventoryCostPolicyResponse> { return { data: await this.policy.read() }; }

  @Get('coverage') @Header('Cache-Control', 'no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Read a bounded private page of reconciled cost coverage; unknown stock remains unvalued' })
  @ApiQuery({ name: 'warehouseId', type: String, required: true }) @ApiQuery({ name: 'variantId', type: String, required: false })
  @ApiQuery({ name: 'afterBalanceId', type: String, required: false })
  @ApiOkResponse({ schema: costPolicySchemas.coverage }) @ApiResponse({ status: 400, schema: costPolicySchemas.invalid })
  async coverage(@CurrentPrincipal() principal: AuthPrincipalContext, @Query() input: Parameters<InventoryCostPolicyService['coverage']>[1]): Promise<InventoryCostCoverageResponse> {
    return { data: await this.policy.coverage(principal, input, getRequestId()) };
  }

  @Get('posting-history') @Header('Cache-Control', 'no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Read immutable scoped inventory cost posting history; current physical stock is not a valuation' })
  @ApiQuery({ name: 'warehouseId', type: String, required: true }) @ApiQuery({ name: 'locationId', type: String, required: true })
  @ApiQuery({ name: 'variantId', type: String, required: true }) @ApiQuery({ name: 'beforeSequence', type: String, required: false })
  @ApiOkResponse({ schema: costPolicySchemas.history }) @ApiResponse({ status: 400, schema: costPolicySchemas.invalid })
  async history(@CurrentPrincipal() principal: AuthPrincipalContext, @Query() input: Parameters<InventoryCostPolicyService['history']>[1]) {
    return { data: await this.policy.history(principal, input) };
  }

  @Post('posting') @HttpCode(200) @Header('Cache-Control', 'no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Review current scoped IRR and COGS or confirm an exact reviewed cutoff once' })
  @ApiBody({ schema: { type: 'object', required: ['warehouseId','locationId','variantId'], additionalProperties: false, properties: {
    warehouseId: { type: 'string' }, locationId: { type: 'string' }, variantId: { type: 'string' },
    approval: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    openingStocktakeItemId: { type: 'string', maxLength: 128 }, historyVerified: { type: 'boolean', enum: [true] },
  } } })
  @ApiOkResponse({ schema: { type: 'object', properties: { data: { type: 'object', required: ['state','posted'], properties: {
    state: { type: 'string', enum: ['BLOCKED','DISABLED','READY','POSTED'] }, reason: { type: 'string' },
    posted: { type: 'object', nullable: true, properties: {
      sequence: { type: 'integer' }, version: { type: 'integer' }, method: { type: 'string' }, quantity: { type: 'integer' },
      remainingIrr: { type: 'string' }, acquiredIrr: { type: 'string' }, cogsIrr: { type: 'string' }, postedAt: { type: 'string' }, opening: { type: 'boolean' }, evidencedOpening: { type: 'boolean' },
    } }, version: { type: 'integer' }, method: { type: 'string' }, opening: { type: 'boolean' }, evidencedOpening: { type: 'boolean' },
    remainingIrr: { type: 'string' }, acquiredIrr: { type: 'string' }, cogsIrr: { type: 'string' },
    approval: { type: 'string', nullable: true },
  } } } } })
  async posting(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: Parameters<InventoryCostPolicyService['posting']>[1]) {
    return { data: await this.policy.posting(principal, input, getRequestId()) };
  }

  @Put() @Header('Cache-Control', 'no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Append a cost-method configuration; cannot activate valuation or change stock/financial evidence' })
  @ApiHeader({ name: 'Idempotency-Key', required: true }) @ApiBody({ schema: costPolicySchemas.body })
  @ApiOkResponse({ schema: costPolicySchemas.response }) @ApiResponse({ status: 400, schema: costPolicySchemas.invalid })
  @ApiResponse({ status: 409, schema: costPolicySchemas.conflict })
  async revise(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined,
    @Body(new ValidationPipe({ expectedType: InventoryCostPolicyDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) input: InventoryCostPolicyDto): Promise<InventoryCostPolicyResponse> {
    return { data: await this.policy.revise(principal.userId, getRequestId(), input, normalizeIdempotencyKey(key)) };
  }
}
