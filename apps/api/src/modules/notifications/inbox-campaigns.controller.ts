import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import type { InboxCampaignInput } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { InboxCampaignsService } from './inbox-campaigns.service';

class ConsentDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
class ScheduleDto implements InboxCampaignInput {
  @ApiProperty() @IsString() @Length(1, 160) title!: string;
  @ApiProperty() @IsString() @Length(1, 400) body!: string;
  @ApiProperty({ format: 'date-time' }) @IsString() @Length(24, 24) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) @IsString() @Length(24, 24) endsAt!: string;
  @ApiProperty({ enum: ['IN_APP', 'SMS'], required: false }) @IsOptional() @IsIn(['IN_APP', 'SMS']) channel?: 'IN_APP' | 'SMS';
  @ApiProperty({ enum: ['ALL', 'WITH_PREVIOUS_PAID_ORDER', 'WITHOUT_PREVIOUS_PAID_ORDER'], required: false })
  @IsOptional() @IsIn(['ALL', 'WITH_PREVIOUS_PAID_ORDER', 'WITHOUT_PREVIOUS_PAID_ORDER']) segment?: 'ALL' | 'WITH_PREVIOUS_PAID_ORDER' | 'WITHOUT_PREVIOUS_PAID_ORDER';
  @ApiProperty({ required: false, minimum: 1, maximum: 1000 }) @IsOptional() @IsInt() @Min(1) @Max(1000) maxRecipients?: number;
  @ApiProperty({ required: false, minimum: 1, maximum: 1000000000 }) @IsOptional() @IsInt() @Min(1) @Max(1000000000) budgetIrr?: number;
}
class CancelDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion!: number;
}

const keyHeader = { name: 'Idempotency-Key', required: true };
const consentResponse = { type: 'object', required: ['data'], properties: { data: {
  type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } },
} } };
const date = { type: 'string', format: 'date-time' };
const campaign = {
  type: 'object', required: ['id', 'title', 'body', 'version', 'delivered', 'startsAt', 'endsAt', 'cancelledAt', 'completedAt'],
  properties: {
    id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, version: { type: 'integer' }, delivered: { type: 'integer' },
    startsAt: date, endsAt: date, cancelledAt: { ...date, nullable: true }, completedAt: { ...date, nullable: true },
    channel: { type: 'string', enum: ['IN_APP', 'SMS'] }, segment: { type: 'string', enum: ['ALL', 'WITH_PREVIOUS_PAID_ORDER', 'WITHOUT_PREVIOUS_PAID_ORDER'] },
    maxRecipients: { type: 'integer', nullable: true }, budgetIrr: { type: 'integer', nullable: true },
    submitted: { type: 'integer' }, failed: { type: 'integer' }, unknown: { type: 'integer' }, suppressed: { type: 'integer' },
    reportEnabled: { type: 'boolean' }, handsetDelivered: { type: 'integer' }, handsetNotDelivered: { type: 'integer' },
    carrierPending: { type: 'integer' }, reportUnknown: { type: 'integer' }, providerCostCount: { type: 'integer' },
    providerCostTotal: { type: 'string', nullable: true },
  },
};
const campaignResponse = { type: 'object', required: ['data'], properties: { data: campaign } };

@ApiTags('inbox-campaigns')
@ApiBearerAuth('access-token')
@RequireAuthentication('CUSTOMER_OTP')
@RequireLiveSession()
@Controller({ path: 'notifications/campaigns/me', version: '1' })
export class InboxCampaignConsentController {
  constructor(private readonly service: InboxCampaignsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: consentResponse })
  async consent(@CurrentPrincipal() principal: AuthPrincipalContext) {
    return { data: await this.service.consent(principal.userId) };
  }

  @Put()
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: consentResponse })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() dto: ConsentDto) {
    return { data: await this.service.setConsent(principal.userId, dto.enabled, key) };
  }
}

@ApiTags('inbox-campaigns')
@ApiBearerAuth('access-token')
@RequireAuthentication('STAFF_MFA')
@RequirePermission('settings.manage')
@Controller({ path: 'notifications/campaigns/admin', version: '1' })
export class InboxCampaignAdminController {
  constructor(private readonly service: InboxCampaignsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: campaign } } } })
  async list() { return { data: await this.service.list() }; }

  @Post()
  @HttpCode(200)
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: campaignResponse })
  async schedule(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() dto: ScheduleDto) {
    return { data: await this.service.schedule(principal.userId, key, dto) };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: campaignResponse })
  async cancel(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() dto: CancelDto) {
    return { data: await this.service.cancel(principal.userId, id, dto.expectedVersion, key) };
  }
}
