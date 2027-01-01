import { Body, Controller, Get, Header, Inject, Logger, Optional, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import type { StorefrontContactsAdminResponse, StorefrontContactsPublicResponse, StorefrontIdentityAdminResponse } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { supportChatAvailable } from '../support-chat/support-chat-availability';
import { StorefrontContactsService } from './storefront-contacts.service';
import { identitySchemas } from './storefront-identity.openapi';
import { StorefrontTrustBadgesService } from './storefront-trust-badges.service';

@Controller({ path: 'catalog/storefront-contacts', version: '1' })
export class StorefrontContactsController {
  private readonly logger = new Logger(StorefrontContactsController.name);
  constructor(@Inject(StorefrontContactsService) private readonly service: StorefrontContactsService, @Optional() @Inject(StorefrontTrustBadgesService) private readonly badges?: StorefrontTrustBadgesService) {}

  @Get()
  @ApiOperation({ summary: 'Published storefront contact links' })
  @ApiQuery({ name: 'includeTrustBadges', required: false, enum: ['1'], description: 'Include published generic trust badges; no-store response.' })
  async publicConfig(@Res({ passthrough: true }) response: Pick<Response, 'setHeader'>, @Query('includeTrustBadges') includeTrustBadges?: string): Promise<StorefrontContactsPublicResponse> {
    const contacts = await this.service.readPublic();
    const available = supportChatAvailable();
    // Never cache permission to open a live chat; the default contact payload is unchanged.
    response.setHeader('Cache-Control', available || includeTrustBadges === '1' ? 'no-store' : 'public, max-age=15, stale-while-revalidate=30');
    const trustBadges = includeTrustBadges === '1' && this.badges ? await this.badges.readPublic().catch(() => {
      // An unavailable optional badge projection must not take down the existing seal or contacts.
      this.logger.warn('Generic storefront trust badge projection unavailable');
      return [];
    }) : undefined;
    return { data: { ...contacts, ...(available ? { supportChatAvailable: true as const } : {}), ...(trustBadges !== undefined ? { trustBadges } : {}) } };
  }

  @Get('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async adminConfig(): Promise<StorefrontContactsAdminResponse> { return { data: { config: await this.service.readAdmin() } }; }

  @Put('admin/identity')
  @ApiBody({ schema: identitySchemas.body })
  @ApiOkResponse({ schema: identitySchemas.response })
  @ApiResponse({ status: 400, schema: identitySchemas.invalid })
  @ApiResponse({ status: 401, schema: identitySchemas.unauthorized })
  @ApiResponse({ status: 403, schema: identitySchemas.forbidden })
  @ApiResponse({ status: 409, schema: identitySchemas.conflict })
  @ApiBearerAuth('access-token')
  @RequireFreshAuthentication('STAFF_MFA')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async updateIdentity(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: unknown): Promise<StorefrontIdentityAdminResponse> {
    return { data: { config: await this.service.updateIdentity(principal.userId, getRequestId(), input) } };
  }

  @Put('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: unknown): Promise<StorefrontContactsAdminResponse> {
    return { data: { config: await this.service.update(principal.userId, getRequestId(), input) } };
  }
}
