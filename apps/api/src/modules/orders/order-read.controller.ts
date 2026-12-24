import type { Request, Response } from 'express';
import {
  Body,
  Controller,
  Header,
  Post,
  HttpCode, NotFoundException, Req, Res,
  Get,
  Inject,
  Param,
  Query,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type {
  AdminOrderDetailResponse,
  AdminOrderListResponse,
  CustomerOrderDetailResponse,
  CustomerOrderListResponse,
} from '@iranyaragh/contracts';
import {
  CurrentPrincipal,
  RequireAuthentication,
  RequirePermission,
} from '../auth/auth.guard';
import { RateLimitService } from '../auth/rate-limit.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import {
  AdminOrderListQueryDto,
  CustomerOrderListQueryDto,
  FULFILLMENT_STATUS_VALUES,
  ORDER_STATUS_VALUES,
  PAYMENT_STATUS_VALUES,
} from './order-read.dto';
import { openApiOrderRead } from './order-read.openapi';
import { FUNNEL_COOKIE, FUNNEL_COOKIE_OPTIONS, FUNNEL_POLICY, FUNNEL_TTL, funnelCookieDigest, funnelOrigin, requireFunnelOrigin } from './funnel-consent';
import { funnelConfig, OrderFunnelService } from './order-funnel.service';
import { OrderReadService } from './order-read.service';

const customerQueryPipe = new ValidationPipe({
  expectedType: CustomerOrderListQueryDto,
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const adminQueryPipe = new ValidationPipe({
  expectedType: AdminOrderListQueryDto,
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

@ApiTags('orders')
@ApiBearerAuth('access-token')
@Controller({ path: 'orders', version: '1' })
export class OrderReadController {
  constructor(
    @Inject(OrderReadService) private readonly orders: OrderReadService,
    @Inject(OrderFunnelService) private readonly funnel: OrderFunnelService,
    @Inject(RateLimitService) private readonly analyticsRate: RateLimitService,
  ) {}

  @Get('admin')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('orders.read')
  @ApiOperation({ summary: 'List the permissioned staff order queue' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 10_000,
  })
  @ApiQuery({
    name: 'perPage',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({ name: 'status', required: false, enum: ORDER_STATUS_VALUES })
  @ApiQuery({
    name: 'paymentStatus',
    required: false,
    enum: PAYMENT_STATUS_VALUES,
  })
  @ApiQuery({
    name: 'fulfillmentStatus',
    required: false,
    enum: FULFILLMENT_STATUS_VALUES,
  })
  @ApiQuery({
    name: 'createdFrom',
    required: false,
    type: String,
    format: 'date-time',
  })
  @ApiQuery({
    name: 'createdTo',
    required: false,
    type: String,
    format: 'date-time',
  })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ['createdAt', 'updatedAt', 'grandTotal'],
  })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    maxLength: 120,
    description:
      'Case-insensitive order-number search only; PII search is not enabled.',
  })
  @ApiOkResponse({ schema: openApiOrderRead.adminList })
  @ApiResponse({ status: 400, schema: openApiOrderRead.failures.validation })
  @ApiResponse({ status: 401, schema: openApiOrderRead.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiOrderRead.failures.forbidden })
  listAdmin(
    @Query(adminQueryPipe) query: AdminOrderListQueryDto,
  ): Promise<AdminOrderListResponse> {
    return this.orders.listAdminOrders(query);
  }

  @Get('admin/:id')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('orders.read')
  @ApiOperation({
    summary: 'Read staff-safe order detail and immutable activity',
  })
  @ApiParam({ name: 'id', type: String })
  @ApiOkResponse({ schema: openApiOrderRead.adminDetail })
  @ApiResponse({ status: 401, schema: openApiOrderRead.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiOrderRead.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiOrderRead.failures.adminNotFound })
  getAdmin(@Param('id') id: string): Promise<AdminOrderDetailResponse> {
    return this.orders.getAdminOrder(id);
  }

  @Get()
  @RequireAuthentication('CUSTOMER_OTP')
  @ApiOperation({ summary: 'List orders owned by the authenticated customer' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 10_000,
  })
  @ApiQuery({
    name: 'perPage',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({ name: 'status', required: false, enum: ORDER_STATUS_VALUES })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiOkResponse({ schema: openApiOrderRead.customerList })
  @ApiResponse({ status: 400, schema: openApiOrderRead.failures.validation })
  @ApiResponse({ status: 401, schema: openApiOrderRead.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiOrderRead.failures.forbidden })
  listCustomer(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Query(customerQueryPipe) query: CustomerOrderListQueryDto,
  ): Promise<CustomerOrderListResponse> {
    return this.orders.listCustomerOrders(principal.userId, query);
  }

  @Post('analytics/consent/status')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(200)
  async analyticsConsentStatus(@Req() request: Request) {
    const origin = funnelOrigin(process.env);
    if (!origin || !funnelConfig(process.env)) throw new NotFoundException();
    requireFunnelOrigin(request, origin);
    await this.analyticsRate.enforce({ dimension: 'ga4-consent-status:ip', value: request.ip ?? request.socket.remoteAddress ?? 'unknown', context: 'ip' });
    return { active: await this.funnel.consentActive(funnelCookieDigest(request)) };
  }

  @Post('analytics/consent/grant')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(204)
  async grantAnalyticsConsent(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    const origin = funnelOrigin(process.env);
    if (!origin || !funnelConfig(process.env)) throw new NotFoundException();
    requireFunnelOrigin(request, origin);
    if (!body || typeof body !== 'object' || Object.keys(body).length !== 2 || !('version' in body) || !('measurementId' in body) ||
        body.version !== FUNNEL_POLICY || body.measurementId !== process.env.GA4_FUNNEL_MEASUREMENT_ID || !request.is('application/json')) throw new NotFoundException();
    await this.analyticsRate.enforce({ dimension: 'ga4-consent-grant:ip', value: request.ip ?? request.socket.remoteAddress ?? 'unknown', context: 'ip' });
    const token = await this.funnel.grant(funnelCookieDigest(request));
    if (token) response.cookie(FUNNEL_COOKIE, token, { ...FUNNEL_COOKIE_OPTIONS, maxAge: FUNNEL_TTL });
  }

  @Post('analytics/consent/revoke')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(204)
  async revokeAnalyticsConsent(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const origin = funnelOrigin(process.env);
    if (!origin) throw new NotFoundException();
    requireFunnelOrigin(request, origin);
    await this.funnel.revoke(funnelCookieDigest(request));
    response.clearCookie(FUNNEL_COOKIE, FUNNEL_COOKIE_OPTIONS);
  }

  @Post(':id/analytics')
  @RequireAuthentication('CUSTOMER_OTP')
  @ApiExcludeEndpoint()
  @Header('Cache-Control', 'private, no-store')
  async receiveFunnel(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const origin = funnelOrigin(process.env);
    if (!origin) throw new NotFoundException();
    requireFunnelOrigin(request, origin);
    await this.funnel.record(principal.userId, id, body, funnelCookieDigest(request));
    return { data: { received: true } };
  }

  @Get(':id')
  @RequireAuthentication('CUSTOMER_OTP')
  @ApiOperation({
    summary: 'Read an order owned by the authenticated customer',
  })
  @ApiParam({ name: 'id', type: String })
  @ApiOkResponse({ schema: openApiOrderRead.customerDetail })
  @ApiResponse({ status: 401, schema: openApiOrderRead.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiOrderRead.failures.forbidden })
  @ApiResponse({
    status: 404,
    schema: openApiOrderRead.failures.customerNotFound,
  })
  getCustomer(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Param('id') id: string,
  ): Promise<CustomerOrderDetailResponse> {
    return this.orders.getCustomerOrder(principal.userId, id);
  }
}
