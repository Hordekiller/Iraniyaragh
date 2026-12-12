import { BadRequestException, Body, Controller, Get, Header, Headers, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import type { MarketplaceChannel, SalesChannelOnboarding, SalesChannelSettingsInput } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { SalesChannelsService } from './sales-channels.service';

const states = ['NOT_REGISTERED', 'SUBMITTED', 'APPROVED', 'LIVE', 'PAUSED'] as const;
class SettingsDto implements SalesChannelSettingsInput {
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) expectedVersion!: number;
  @ApiProperty({ enum: [...states] }) @IsIn(states) onboarding!: SalesChannelOnboarding;
  @ApiProperty({ type: String, nullable: true, maxLength: 120 })
  @ValidateIf((_row, value) => value !== null) @IsString() @MaxLength(120) merchantReference!: string | null;
  @ApiProperty() @IsBoolean() trackingEnabled!: boolean;
  @ApiProperty({ type: [String], maxItems: 12 })
  @IsArray() @ArrayMaxSize(12) @Matches(/^[A-Za-z0-9_-]{1,64}$/u, { each: true }) sampleProductIds!: string[];
}

const string = { type: 'string' };
const view = { type: 'object', required: ['channel', 'registrationUrl', 'version', 'onboarding', 'merchantReference', 'trackingEnabled', 'sampleProductIds', 'samples'],
  properties: { channel: { ...string, enum: ['TOROB', 'EMALLS'] }, registrationUrl: { ...string, format: 'uri' }, version: { type: 'integer' }, onboarding: { ...string, enum: [...states] },
    merchantReference: { ...string, nullable: true }, trackingEnabled: { type: 'boolean' }, sampleProductIds: { type: 'array', items: string },
    samples: { type: 'array', items: { type: 'object', required: ['id', 'slug', 'name'], properties: { id: string, slug: string, name: string } } } } };

function channelOf(value: string): MarketplaceChannel {
  if (value !== 'TOROB' && value !== 'EMALLS') throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown marketplace channel.' });
  return value;
}

@ApiTags('sales-channel-settings')
@ApiBearerAuth('access-token')
@RequireAuthentication('STAFF_MFA')
@RequirePermission('settings.manage')
@Controller({ path: 'settings/admin/sales-channels', version: '1' })
export class SalesChannelsController {
  constructor(private readonly service: SalesChannelsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: view } } } })
  async list() { return { data: await this.service.list() }; }

  @Put(':channel')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ schema: { type: 'object', required: ['data'], properties: { data: view } } })
  async update(@Param('channel') channel: string, @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string, @Body() input: SettingsDto) {
    return { data: await this.service.update(channelOf(channel), principal.userId, key, input) };
  }
}
