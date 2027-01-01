import { Body, Controller, Get, Header, Inject, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiResponse } from '@nestjs/swagger';
import type { StorefrontFooterAdminResponse, StorefrontFooterPublicResponse } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { StorefrontFooterService } from './storefront-footer.service';
import { footerSchemas } from './storefront-footer.openapi';
@Controller({ path: 'catalog/storefront-footer', version: '1' })
export class StorefrontFooterController {
  constructor(@Inject(StorefrontFooterService) private readonly service: StorefrontFooterService) {}
  @Get()
  @ApiOperation({ summary: 'Published storefront footer links' })
  @ApiOkResponse({ schema: footerSchemas.publicResponse })
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=30')
  async publicConfig(): Promise<StorefrontFooterPublicResponse> { return { data: await this.service.readPublic() }; }
  @Get('admin')
  @ApiOkResponse({ schema: footerSchemas.adminResponse })
  @ApiResponse({ status: 401, schema: footerSchemas.unauthorized })
  @ApiResponse({ status: 403, schema: footerSchemas.forbidden })
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async adminConfig(): Promise<StorefrontFooterAdminResponse> { return { data: { config: await this.service.readAdmin() } }; }
  @Put('admin')
  @ApiBody({ schema: footerSchemas.body })
  @ApiOkResponse({ schema: footerSchemas.adminResponse })
  @ApiResponse({ status: 400, schema: footerSchemas.invalid })
  @ApiResponse({ status: 401, schema: footerSchemas.unauthorized })
  @ApiResponse({ status: 403, schema: footerSchemas.forbidden })
  @ApiResponse({ status: 409, schema: footerSchemas.conflict })
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: unknown): Promise<StorefrontFooterAdminResponse> {
    return { data: { config: await this.service.update(principal.userId, getRequestId(), input) } };
  }
}
