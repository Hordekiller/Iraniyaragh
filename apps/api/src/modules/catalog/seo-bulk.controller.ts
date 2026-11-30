import { Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { CurrentPrincipal, RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { SeoBulkApplyDto, SeoBulkPreviewDto } from './seo-bulk.dto';
import { SeoBulkService } from './seo-bulk.service';

@Controller({ path: 'catalog', version: '1' })
export class SeoBulkController {
  constructor(private readonly bulk: SeoBulkService) {}

  @Post('admin/seo/bulk/preview')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.write')
  async preview(@Body() input: SeoBulkPreviewDto) { return this.bulk.preview(input); }

  @Post('admin/seo/bulk/apply')
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Stable 8-96 character key retained across ambiguous retries.' })
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.write')
  async apply(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() input: SeoBulkApplyDto) { return this.bulk.apply(principal.userId, key, input); }
}
