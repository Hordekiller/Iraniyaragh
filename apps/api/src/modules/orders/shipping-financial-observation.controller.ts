import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { getRequestId } from '../../common/request-context';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { ShippingFinancialObservationService } from './shipping-financial-observation.service';
import { ShippingFinancialObservationReportService } from './shipping-financial-observation-report.service';

@ApiTags('shipping-financial-observation')
@ApiBearerAuth('access-token')
@Controller({ path: 'shipping/admin/financial-observations', version: '1' })
@RequireAuthentication('STAFF_MFA')
export class ShippingFinancialObservationController {
  constructor(@Inject(ShippingFinancialObservationService) private readonly observation: ShippingFinancialObservationService,
    @Inject(ShippingFinancialObservationReportService) private readonly reporting: ShippingFinancialObservationReportService) {}
  @Get('report') @Header('Cache-Control','no-store') @RequirePermission('shipping.costs.observe.read') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Read aggregate historical documentary observations; not settlement or entitlement' })
  report(@Query() query: unknown) { return this.reporting.report(query); }

  @Get('orders/:id') @Header('Cache-Control','no-store') @RequirePermission('shipping.costs.observe.read') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({ summary: 'Read immutable historical paid shipping cost observations' })
  history(@Param('id') orderId: string, @Query() query: unknown) { return this.observation.history(orderId, query); }

  @Post('orders/:id') @HttpCode(200) @Header('Cache-Control','no-store') @RequirePermission('shipping.costs.observe') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Record a documentary financial observation only; no charge or refund' })
  record(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('id') orderId: string,
    @Headers('idempotency-key') key: string | undefined, @Body() input: unknown) {
    return this.observation.record(orderId, input, { actorId: principal.userId, requestId: getRequestId(), idempotencyKey: normalizeIdempotencyKey(key) });
  }
}
