import { ApiBearerAuth, ApiBody } from '@nestjs/swagger';
import { PageIntroService } from './page-intro.service';
import { Body, Controller, Get, Header, Inject, Param, Put } from '@nestjs/common';
import type { PageIntroCommand, SeoPageListResponse, SeoPageResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { PublicCatalogCache } from './public-catalog-cache.interceptor';
import { SeoPagesService } from './seo-pages.service';
import { SeoPageUpdateDto } from './seo-pages.dto';

@Controller({ path: 'catalog', version: '1' })
export class SeoPagesController {
  constructor(@Inject(SeoPagesService) private readonly pages: SeoPagesService, @Inject(PageIntroService) private readonly intros: PageIntroService) {}

  @Get('seo/pages/:key')
  @PublicCatalogCache()
  async publicPage(@Param('key') key: string) {
    const result = await this.pages.getPublic(key);
    // An unavailable optional overlay must not discard the existing SEO projection.
    const intro = await this.intros.published(key).catch(() => null);
    return intro ? { data: { ...result.data, intro } } : result;
  }

  @Get('seo/help-editorial')
  @Header('Cache-Control', 'no-store')
  async publicHelpEditorial() {
    return { data: await this.intros.publishedHelp() };
  }

  @Get('admin/page-intros/:key')
  @ApiBearerAuth('access-token')
  @Header('Cache-Control', 'no-store')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  async introduction(@Param('key') key: string) {
    return { data: await this.intros.read(key) };
  }

  @Put('admin/page-intros/:key')
  @ApiBearerAuth('access-token')
  @Header('Cache-Control', 'no-store')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiBody({ schema: { oneOf: [
    { type: 'object', additionalProperties: false, required: ['action', 'expectedVersion', 'text'], properties: {
      action: { type: 'string', enum: ['draft'] }, expectedVersion: { type: 'integer', minimum: 0 },
      text: { type: 'string', nullable: true, maxLength: 300 },
    } },
    { type: 'object', additionalProperties: false, required: ['action', 'expectedVersion', 'source'], properties: {
      action: { type: 'string', enum: ['restore'] }, expectedVersion: { type: 'integer', minimum: 0 },
      source: { type: 'integer', minimum: 1 },
    } },
    { type: 'object', additionalProperties: false, required: ['action', 'expectedVersion'], properties: {
      action: { type: 'string', enum: ['publish'] }, expectedVersion: { type: 'integer', minimum: 0 },
    } },
  ] } })
  async editIntroduction(@CurrentPrincipal() principal: AuthPrincipalContext,
    @Param('key') key: string, @Body() command: PageIntroCommand) {
    return { data: await this.intros.write(key, principal.userId, command) };
  }

  @Get('admin/seo/pages')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.read')
  async list(): Promise<SeoPageListResponse> { return this.pages.list(); }

  @Put('admin/seo/pages/:key')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.write')
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('key') key: string, @Body() input: SeoPageUpdateDto): Promise<SeoPageResponse> { return this.pages.update(principal.userId, key, input); }
}
