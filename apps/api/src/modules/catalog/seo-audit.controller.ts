import { Controller, Get, Query } from '@nestjs/common';
import { RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import { SeoAuditQueryDto } from './seo-audit.dto';
import { SeoAuditService } from './seo-audit.service';

@Controller({ path: 'catalog', version: '1' })
export class SeoAuditController {
  constructor(private readonly audit: SeoAuditService) {}

  @Get('admin/seo/audit')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.read')
  async list(@Query() query: SeoAuditQueryDto) { return this.audit.list(query); }
}
