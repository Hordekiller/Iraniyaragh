import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ShippingPackageCommandResponse, ShippingPackageResponse, ShippingPackagesResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { ShippingPackageCatalogService } from './shipping-package-catalog.service';
import { packageSchemas } from './shipping-package-catalog.openapi';

@ApiTags('shipping-package-catalog')
@ApiBearerAuth('access-token')
@Controller({ path: 'settings/admin/shipping-packages', version: '1' })
@RequireAuthentication('STAFF_MFA')
@RequirePermission('shipping.packages.read')
@ApiResponse({ status: 401, schema: packageSchemas.unauthorized })
@ApiResponse({ status: 403, schema: packageSchemas.forbidden })
@ApiResponse({ status: 400, schema: packageSchemas.invalid })
@ApiResponse({ status: 500, schema: packageSchemas.unavailable })
export class ShippingPackageCatalogController {
  constructor(@Inject(ShippingPackageCatalogService) private readonly catalog: ShippingPackageCatalogService) {}
  @Get() @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List current measured package revisions, including drafts and retired definitions' })
  @ApiQuery({ name: 'afterCode', required: false, schema: packageSchemas.code })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  @ApiOkResponse({ schema: packageSchemas.list })
  async list(@Query() raw: unknown): Promise<ShippingPackagesResponse> { return { data: await this.catalog.list(raw) }; }

  @Get(':code') @Header('Cache-Control', 'no-store') @RequirePermission('shipping.packages.read')
  @ApiOperation({ summary: 'Read the latest measured package revision' })
  @ApiParam({ name: 'code', schema: packageSchemas.code })
  @ApiOkResponse({ schema: packageSchemas.response }) @ApiResponse({ status: 404, schema: packageSchemas.notFound })
  async read(@Param('code') code: string): Promise<ShippingPackageResponse> { return { data: { package: await this.catalog.read(code) } }; }

  @Put(':code/draft') @Header('Cache-Control', 'no-store')
  @RequirePermission('shipping.packages.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Append a measured package draft; never approve or activate it' })
  @ApiParam({ name: 'code', schema: packageSchemas.code }) @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: packageSchemas.draft }) @ApiOkResponse({ schema: packageSchemas.commandResponse }) @ApiResponse({ status: 409, schema: packageSchemas.conflict })
  async draft(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('code') code: string, @Headers('idempotency-key') key: string | undefined, @Body() input: unknown): Promise<ShippingPackageCommandResponse> {
    return { data: { package: await this.catalog.draft(principal.userId, getRequestId(), code, input, normalizeIdempotencyKey(key)) } };
  }
  @Post(':code/approve') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @RequirePermission('shipping.packages.approve') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Physically approve the exact current draft; never activate checkout use' })
  @ApiParam({ name: 'code', schema: packageSchemas.code }) @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: packageSchemas.transition }) @ApiOkResponse({ schema: packageSchemas.commandResponse }) @ApiResponse({ status: 409, schema: packageSchemas.conflict })
  async approve(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('code') code: string, @Headers('idempotency-key') key: string | undefined, @Body() input: unknown): Promise<ShippingPackageCommandResponse> {
    return { data: { package: await this.catalog.approve(principal.userId, getRequestId(), code, input, normalizeIdempotencyKey(key)) } };
  }
  @Post(':code/retire') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @RequirePermission('shipping.packages.approve') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Retire or withdraw the exact current measured package; preserve immutable history' })
  @ApiParam({ name: 'code', schema: packageSchemas.code }) @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: packageSchemas.transition }) @ApiOkResponse({ schema: packageSchemas.commandResponse }) @ApiResponse({ status: 409, schema: packageSchemas.conflict })
  async retire(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('code') code: string, @Headers('idempotency-key') key: string | undefined, @Body() input: unknown): Promise<ShippingPackageCommandResponse> {
    return { data: { package: await this.catalog.retire(principal.userId, getRequestId(), code, input, normalizeIdempotencyKey(key)) } };
  }
}
