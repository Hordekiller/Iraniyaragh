import { loyaltyBlockers } from './loyalty-readiness';
import { Body, Controller, Get, Header, Headers, Query, HttpCode, Inject, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { UpdateLoyaltyPolicy } from '@iranyaragh/contracts';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { loyaltyOpenApi } from './loyalty.openapi';
import { LoyaltyService } from './loyalty.service';

@ApiTags('loyalty')
@ApiBearerAuth('access-token')
@RequireAuthentication('CUSTOMER_OTP')
@RequireLiveSession()
@Controller({ path: 'loyalty/me', version: '1' })
export class LoyaltyCustomerController {
  constructor(@Inject(LoyaltyService) private readonly service: LoyaltyService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: loyaltyOpenApi.account })
  @ApiOperation({ summary: 'Read current earning rules, referral status and durable point balance' })
  async account(@CurrentPrincipal() principal: AuthPrincipalContext) {
    return { data: await this.service.account(principal.userId) };
  }

  @Get('redemption')
  @Header('Cache-Control', 'private, no-store')
  @ApiQuery({ name: 'quoteId', type: String, required: false })
  @ApiOkResponse({ schema: loyaltyOpenApi.options })
  async options(@CurrentPrincipal() principal: AuthPrincipalContext, @Query('quoteId') quoteId?: string) {
    const valid = quoteId === undefined || (typeof quoteId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/u.test(quoteId));
    return { data: { options: valid ? await this.service.options(principal.userId, quoteId) : [] } };
  }

  @Post('invite')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ schema: loyaltyOpenApi.invite })
  async invite(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key?: string) {
    return { data: await this.service.makeInvite(principal.userId, normalizeIdempotencyKey(key)) };
  }

  @Post('referral')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: { type: 'object', required: ['code'], properties: { code: { type: 'string', pattern: '^[a-fA-F0-9]{32}$' } } } })
  @ApiOkResponse({ schema: loyaltyOpenApi.attach })
  async referral(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Body('code') code: unknown) {
    return { data: await this.service.attachInvite(principal.userId, normalizeIdempotencyKey(key), code) };
  }
}

@ApiTags('loyalty')
@ApiBearerAuth('access-token')
@RequireAuthentication('STAFF_MFA')
@RequirePermission('settings.manage')
@Controller({ path: 'settings/admin/loyalty', version: '1' })
export class LoyaltyAdminController {
  constructor(@Inject(LoyaltyService) private readonly service: LoyaltyService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: loyaltyOpenApi.readiness })
  async policy() { return { data: { policy: await this.service.policy(), blockers: loyaltyBlockers() } }; }

  @Get('redemption')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: loyaltyOpenApi.settings })
  async settings() { return { data: await this.service.redemptionSettings() }; }

  @Put('redemption')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: loyaltyOpenApi.approve })
  @ApiOkResponse({ schema: loyaltyOpenApi.settings })
  async approve(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined,
    @Body() input: { expectedVersion: number; terms: unknown }) {
    return { data: await this.service.approveTiers(principal.userId, normalizeIdempotencyKey(key), input) };
  }

  @Put()
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: loyaltyOpenApi.update })
  @ApiOkResponse({ schema: loyaltyOpenApi.policy })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Body() input: UpdateLoyaltyPolicy) {
    return { data: { policy: await this.service.updatePolicy(principal.userId, normalizeIdempotencyKey(key), input) } };
  }
}
