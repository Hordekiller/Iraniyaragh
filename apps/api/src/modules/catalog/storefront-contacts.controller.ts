import { Body, Controller, Get, Header, Inject, Put, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import type { StorefrontContactsAdminResponse, StorefrontContactsPublicResponse } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { supportChatAvailable } from '../support-chat/support-chat-availability';
import { StorefrontContactsService } from './storefront-contacts.service';

@Controller({ path: 'catalog/storefront-contacts', version: '1' })
export class StorefrontContactsController {
  constructor(@Inject(StorefrontContactsService) private readonly service: StorefrontContactsService) {}

  @Get()
  @ApiOperation({ summary: 'Published storefront contact links' })
  async publicConfig(@Res({ passthrough: true }) response: Pick<Response, 'setHeader'>): Promise<StorefrontContactsPublicResponse> {
    const contacts = await this.service.readPublic();
    const available = supportChatAvailable();
    // Never cache permission to open a live chat; the default contact payload is unchanged.
    response.setHeader('Cache-Control', available ? 'no-store' : 'public, max-age=15, stale-while-revalidate=30');
    return { data: available ? { ...contacts, supportChatAvailable: true } : contacts };
  }

  @Get('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async adminConfig(): Promise<StorefrontContactsAdminResponse> { return { data: { config: await this.service.readAdmin() } }; }

  @Put('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: unknown): Promise<StorefrontContactsAdminResponse> {
    return { data: { config: await this.service.update(principal.userId, getRequestId(), input) } };
  }
}
