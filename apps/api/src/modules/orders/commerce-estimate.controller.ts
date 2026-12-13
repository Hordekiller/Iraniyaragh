import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { CommerceEstimateInput, CommerceEstimateResponse } from '@iranyaragh/contracts';
import type { Request } from 'express';
import { CurrentPrincipal, RequireAuthentication } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { RateLimitService } from '../auth/rate-limit.service';
import { cartPromotion } from './checkout.openapi';
import { CommerceEstimateService } from './commerce-estimate.service';

const object = (properties: Record<string, SchemaObject>, required = Object.keys(properties)): SchemaObject => ({
  type: 'object', properties, required,
});
const string: SchemaObject = { type: 'string' };
const integer: SchemaObject = { type: 'integer', minimum: 0 };
const boolean: SchemaObject = { type: 'boolean' };
const money = object({ amount: { ...string, pattern: '^[0-9]+$' }, currency: { ...string, enum: ['IRR'] } });
const array = (items: SchemaObject): SchemaObject => ({ type: 'array', items });
const point = object({ quantity: integer, lineTotal: money, unitPrice: { ...money, nullable: true }, tierSaving: money, tradeSaving: money, trade: boolean });
const lineBasket = object({
  lines: { ...array(object({ variantId: { ...string, maxLength: 191 }, quantity: { ...integer, minimum: 1, maximum: 999999 } })), minItems: 1, maxItems: 100 },
});
const input = (basket: SchemaObject) => object({
  basket, destination: object({ version: { ...integer, minimum: 1 }, provinceId: string, cityId: string }),
}, ['basket']);
const state = (value: string): SchemaObject => ({ ...string, enum: [value] });
const response = object({ data: object({
  promotion: cartPromotion,
  lines: array(object({ variantId: string, quantity: integer, publicUnitPrice: money, current: { ...point, nullable: true }, tiers: array(point) })),
  shipping: { type: 'object', nullable: true, oneOf: [
    { type: 'object', nullable: true, properties: { state: { ...string, enum: ['UNAVAILABLE', 'CHOOSE_DESTINATION'] } }, required: ['state'] },
    object({ state: state('FREE'), methodTitle: string }),
    object({ state: state('PROGRESS'), methodTitle: string, remainingAmount: money, remainingQuantity: integer, progress: { ...integer, maximum: 100 } }),
  ] },
}) });

@ApiTags('commerce-estimates')
@Controller({ path: 'commerce/estimate', version: '1' })
export class CommerceEstimateController {
  constructor(private readonly estimates: CommerceEstimateService, private readonly rateLimit: RateLimitService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiBody({ schema: input(lineBasket) })
  @ApiOkResponse({ schema: response })
  async publicEstimate(@Req() request: Request, @Body() body: CommerceEstimateInput): Promise<CommerceEstimateResponse> {
    await this.rateLimit.enforce({ dimension: 'commerce-estimate:ip', value: request.ip ?? request.socket.remoteAddress ?? 'unknown', context: 'ip' });
    return { data: await this.estimates.estimate(body, null) };
  }

  @Post('customer')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequireAuthentication('CUSTOMER_OTP')
  @ApiBearerAuth('access-token')
  @ApiBody({ schema: input({ oneOf: [lineBasket, object({ cart: { ...boolean, enum: [true] } })] }) })
  @ApiOkResponse({ schema: response })
  async customerEstimate(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() body: CommerceEstimateInput): Promise<CommerceEstimateResponse> {
    await this.rateLimit.enforce({ dimension: 'commerce-estimate:customer', value: principal.userId, context: 'identifier' });
    return { data: await this.estimates.estimate(body, principal.userId) };
  }
}
