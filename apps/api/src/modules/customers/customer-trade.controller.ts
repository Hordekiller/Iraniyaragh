import { Body, Controller, Get, Header, Headers, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Length, Min } from 'class-validator';
import type { CustomerTradeAccountResponse, CustomerTradeReview } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { CustomersService } from './customers.service';

class TradeApplicationDto {
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString() @Length(1, 120) businessName!: string;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) expectedVersion!: number;
}

const reviewStatuses = ['APPROVED', 'REJECTED', 'REVOKED'] as const;
class TradeReviewDto implements CustomerTradeReview {
  @ApiProperty({ enum: reviewStatuses }) @IsIn(reviewStatuses) status!: (typeof reviewStatuses)[number];
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion!: number;
}

const tradeSchema = {
  type: 'object', required: ['data'],
  properties: { data: {
    type: 'object', required: ['trade'],
    properties: { trade: {
      type: 'object', nullable: true,
      required: ['businessName', 'status', 'version', 'submittedAt', 'reviewedAt'],
      properties: {
        businessName: { type: 'string' },
        status: { type: 'string', enum: ['PENDING', ...reviewStatuses] },
        version: { type: 'integer' },
        submittedAt: { type: 'string', format: 'date-time' },
        reviewedAt: { type: 'string', format: 'date-time', nullable: true },
      },
    } },
  } },
};
const writeHeader = { name: 'Idempotency-Key', required: true };

function context(actorId: string, idempotencyKey: string) {
  return { actorId, idempotencyKey, requestId: getRequestId() ?? null };
}

@ApiTags('customers')
@ApiBearerAuth('access-token')
@Controller({ path: 'customers', version: '1' })
export class CustomerTradeController {
  constructor(private readonly customers: CustomersService) {}

  @Get('me/trade')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: tradeSchema })
  async self(@CurrentPrincipal() principal: AuthPrincipalContext): Promise<CustomerTradeAccountResponse> {
    return { data: { trade: await this.customers.readTradeForUser(principal.userId) } };
  }

  @Put('me/trade')
  @RequireAuthentication('CUSTOMER_OTP')
  @RequireLiveSession()
  @Header('Cache-Control', 'private, no-store')
  @ApiHeader(writeHeader)
  @ApiOkResponse({ schema: tradeSchema })
  async apply(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string,
    @Body() input: TradeApplicationDto,
  ): Promise<CustomerTradeAccountResponse> {
    return { data: { trade: await this.customers.applyForTrade(input, context(principal.userId, key)) } };
  }

  @Get('admin/:id/trade')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('customers.read')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: tradeSchema })
  async getAdmin(@Param('id') id: string): Promise<CustomerTradeAccountResponse> {
    return { data: { trade: await this.customers.readTradeForAdmin(id) } };
  }

  @Put('admin/:id/trade')
  @RequireAuthentication('STAFF_MFA')
  @RequireFreshAuthentication('STAFF_MFA')
  @RequirePermission('customers.manage')
  @Header('Cache-Control', 'private, no-store')
  @ApiHeader(writeHeader)
  @ApiOkResponse({ schema: tradeSchema })
  async review(
    @Param('id') id: string,
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string,
    @Body() input: TradeReviewDto,
  ): Promise<CustomerTradeAccountResponse> {
    return { data: { trade: await this.customers.reviewTrade(id, input, context(principal.userId, key)) } };
  }
}
