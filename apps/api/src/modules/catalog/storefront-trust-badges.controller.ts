import { Body, Controller, Get, Header, Inject, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { StorefrontTrustBadgesService } from './storefront-trust-badges.service';

@Controller({ path: 'catalog/storefront-trust-badges', version: '1' })
export class StorefrontTrustBadgesController {
  constructor(@Inject(StorefrontTrustBadgesService) private readonly service: StorefrontTrustBadgesService) {}
  @Get('admin')
  @ApiOperation({ summary: 'Read owner-attested generic trust badge settings' })
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async read() { return { data: { config: await this.service.readAdmin() } }; }
  @Put('admin')
  @ApiOperation({ summary: 'Publish or withdraw owner-attested badges; requires fresh staff MFA' })
  @ApiBody({ schema: { type: 'object', required: ['expectedVersion', 'approvedDomains', 'badges'], properties: {
    expectedVersion: { type: 'integer', minimum: 0 },
    approvedDomains: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 253 } },
    domainsAttested: { type: 'boolean', enum: [true] }, publicationAttested: { type: 'boolean', enum: [true] },
    badges: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false,
      required: ['id', 'issuerType', 'issuerDomain', 'verificationUrl', 'label', 'mediaId', 'enabled', 'expiresAt'],
      properties: { id: { type: 'string' }, issuerType: { type: 'string', enum: ['EXTERNAL_ISSUER'] }, issuerDomain: { type: 'string' },
        verificationUrl: { type: 'string' }, label: { type: 'string' }, mediaId: { type: 'string' }, enabled: { type: 'boolean' },
        expiresAt: { type: 'string', format: 'date-time', nullable: true } } } },
  } } })
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequireFreshAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: unknown) {
    return { data: { config: await this.service.update(principal.userId, getRequestId(), input) } };
  }
}
