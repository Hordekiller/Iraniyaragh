import { loyaltyBlockers } from './loyalty-readiness';
import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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

  @Put()
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: loyaltyOpenApi.update })
  @ApiOkResponse({ schema: loyaltyOpenApi.policy })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Body() input: UpdateLoyaltyPolicy) {
    return { data: { policy: await this.service.updatePolicy(principal.userId, normalizeIdempotencyKey(key), input) } };
  }
}
