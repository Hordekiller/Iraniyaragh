import { Body, Controller, Get, Header, Headers, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import type { NewsletterConsentInput } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { NewsletterService } from './newsletter.service';

class NewsletterConsentDto implements NewsletterConsentInput {
  @ApiProperty({ enum: ['SMS', 'EMAIL'] }) @IsIn(['SMS', 'EMAIL']) channel!: 'SMS' | 'EMAIL';
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty({ maxLength: 40 }) @IsString() @Length(1, 40) consentVersion!: string;
  @ApiProperty({ required: false, minimum: 0, maximum: 2147483647, description: 'Required for a fresh opt-in; optional on withdrawal.' })
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) expectedGeneration?: number;
}
const bool = { type: 'boolean' };
const version = { type: 'string' };
const caps = { type: 'integer', nullable: true };
const pref = { type: 'object', required: ['available', 'verified', 'enabled', 'generation'], properties: { available: bool, verified: bool, enabled: bool, generation: { type: 'integer', minimum: 0 } } };
const admin = { type: 'object', required: ['available', 'subscribed'], properties: { available: bool, subscribed: { type: 'integer' } } };
const smsAdmin = { ...admin, required: [...admin.required, 'maxRecipients', 'maxCostPerSendIrr', 'dailyMaxSends', 'minIntervalHours'],
  properties: { ...admin.properties, maxRecipients: caps, maxCostPerSendIrr: caps, dailyMaxSends: caps, minIntervalHours: caps, alertReport: { type:'object', properties:{
    reportEnabled: bool, submitted:{type:'integer'}, dispatchUnknown:{type:'integer'},dispatchFailed:{type:'integer'},
    handsetDelivered:{type:'integer'},handsetNotDelivered:{type:'integer'},carrierPending:{type:'integer'},reportUnknown:{type:'integer'},
    providerCostCount:{type:'integer'},providerCostTotal:{type:'string',nullable:true},
  },required:['reportEnabled','submitted','dispatchUnknown','dispatchFailed','handsetDelivered','handsetNotDelivered','carrierPending','reportUnknown','providerCostCount','providerCostTotal'] }, readiness: { type: 'object', required: ['enabled','production','providerModeAllowed','approvedPolicy','keyConfigured','lineConfigured','missingFields','blockingReasons'],
    properties: { enabled: bool, production: bool, providerModeAllowed: bool, approvedPolicy: bool, keyConfigured: bool, lineConfigured: bool,
      missingFields: { type: 'array', items: { type: 'string', enum: ['NEWSLETTER_SMS_ENABLED','NEWSLETTER_SMS_APPROVED_POLICY_VERSION','NEWSLETTER_SMS_API_KEY','NEWSLETTER_SMS_LINE_NUMBER','NEWSLETTER_SMS_TIMEOUT_MS','NEWSLETTER_SMS_MAX_RECIPIENTS','NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR','NEWSLETTER_SMS_DAILY_MAX_SENDS','NEWSLETTER_SMS_MIN_INTERVAL_HOURS'] } },
      blockingReasons: { type: 'array', items: { type: 'string', enum: ['NOT_PRODUCTION','SMS_PROVIDER_DISABLED','DISABLED','INVALID_CONFIGURATION','POLICY_NOT_APPROVED'] } },
    } } } };
const response = (sms: typeof bool | typeof pref | typeof smsAdmin, email: typeof bool | typeof pref | typeof admin) => ({
  type: 'object', required: ['data'], properties: { data: {
    type: 'object', required: ['consentVersion', 'channels'], properties: { consentVersion: version, channels: {
      type: 'object', required: ['sms', 'email'], properties: { sms, email },
    } },
  } },
});

@ApiTags('newsletter')
@Controller({ path: 'notifications/newsletter', version: '1' })
export class NewsletterController {
  constructor(private readonly newsletter: NewsletterService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: response(bool, bool) })
  readiness() { return { data: this.newsletter.status() }; }

  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ schema: response(pref, pref) })
  async me(@CurrentPrincipal() principal: AuthPrincipalContext) { return { data: await this.newsletter.me(principal.userId) }; }

  @Put('me')
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @ApiBearerAuth('access-token')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ schema: response(pref, pref) })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() input: NewsletterConsentDto) {
    return { data: await this.newsletter.update(principal.userId, input, key) };
  }

  @Get('admin')
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ schema: response(smsAdmin, admin) })
  async admin() { return { data: await this.newsletter.admin() }; }
}
