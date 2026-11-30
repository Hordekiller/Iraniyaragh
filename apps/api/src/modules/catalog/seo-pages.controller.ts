import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import type { SeoPageListResponse, SeoPageResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { PublicCatalogCache } from './public-catalog-cache.interceptor';
import { SeoPagesService } from './seo-pages.service';
import { SeoPageUpdateDto } from './seo-pages.dto';

@Controller({ path: 'catalog', version: '1' })
export class SeoPagesController {
  constructor(private readonly pages: SeoPagesService) {}

  @Get('seo/pages/:key')
  @PublicCatalogCache()
  async publicPage(@Param('key') key: string) { return this.pages.getPublic(key); }

  @Get('admin/seo/pages')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.read')
  async list(): Promise<SeoPageListResponse> { return this.pages.list(); }

  @Put('admin/seo/pages/:key')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.write')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('key') key: string, @Body() input: SeoPageUpdateDto): Promise<SeoPageResponse> { return this.pages.update(principal.userId, key, input); }
}
