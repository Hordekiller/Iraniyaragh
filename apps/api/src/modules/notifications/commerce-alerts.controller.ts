import { Body, Controller, Get, Header, Headers, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { CommerceAlertsService } from './commerce-alerts.service';

class AlertEnabledDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
class WatchDto extends AlertEnabledDto {
  @ApiProperty({ enum: ['STOCK', 'PRICE'] }) @IsIn(['STOCK', 'PRICE']) kind!: 'STOCK' | 'PRICE';
}
class AlertSettingsDto {
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) expectedVersion!: number;
  @ApiProperty() @IsBoolean() stockEnabled!: boolean;
  @ApiProperty() @IsBoolean() priceEnabled!: boolean;
  @ApiProperty({ type: Number, nullable: true, minimum: 15, maximum: 43200 })
  @ValidateIf((_object, value) => value !== null) @IsInt() @Min(15) @Max(43200) cartDelayMinutes!: number | null;
}

const keyHeader = { name: 'Idempotency-Key', required: true };
const bool = { type: 'boolean' };
const settingsSchema = {
  type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['settings'], properties: {
    settings: { type: 'object', required: ['version', 'stockEnabled', 'priceEnabled', 'cartDelayMinutes'], properties: {
      version: { type: 'integer' }, stockEnabled: bool, priceEnabled: bool, cartDelayMinutes: { type: 'integer', nullable: true },
    } },
  } } },
};
const preferenceSchema = {
  type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['preferences'], properties: {
    preferences: { type: 'object', required: ['enabled', 'cart', 'watches'], properties: {
      enabled: { type: 'object', required: ['stock', 'price', 'cart'], properties: { stock: bool, price: bool, cart: bool } },
      cart: bool, watches: { type: 'array', items: { type: 'object', required: ['variantId', 'kind'], properties: {
        variantId: { type: 'string' }, kind: { type: 'string', enum: ['STOCK', 'PRICE'] },
      } } },
    } },
  } } },
};

@ApiTags('commerce-alerts')
@ApiBearerAuth('access-token')
@Controller({ path: 'notifications/commerce', version: '1' })
export class CommerceAlertsController {
  constructor(private readonly alerts: CommerceAlertsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @ApiOkResponse({ schema: preferenceSchema })
  async preferences(@CurrentPrincipal() principal: AuthPrincipalContext) {
    return { data: { preferences: await this.alerts.preferences(principal.userId) } };
  }

  @Put('cart')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: preferenceSchema })
  async cart(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() input: AlertEnabledDto) {
    return { data: { preferences: await this.alerts.setCart(principal.userId, input.enabled, key) } };
  }

  @Put('watch/:variantId')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: preferenceSchema })
  async watch(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('variantId') variantId: string, @Body() input: WatchDto) {
    return { data: { preferences: await this.alerts.setWatch(principal.userId, variantId, input.kind, input.enabled, key) } };
  }

  @Get('admin')
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @ApiOkResponse({ schema: settingsSchema })
  async readSettings() {
    return { data: { settings: await this.alerts.settings() } };
  }

  @Put('admin')
  @RequireAuthentication('STAFF_MFA')
  @RequireFreshAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @ApiHeader(keyHeader)
  @ApiOkResponse({ schema: settingsSchema })
  async writeSettings(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() input: AlertSettingsDto) {
    return { data: { settings: await this.alerts.updateSettings(principal.userId, key, input) } };
  }
}
