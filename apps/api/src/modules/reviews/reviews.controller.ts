import { BadRequestException, Body, Controller, Get, Header, Headers, Inject, Param, Post, Put, Query, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateBy } from 'class-validator';
import { Transform } from 'class-transformer';
import type {
  ReviewHistoryResponse, ReviewProductOptionsResponse, ProductReviewSource, AdminReviewListResponse, AdminReviewResponse, OwnReviewResponse, ProductReviewStatus, PublicReviewListResponse, ReviewEligibilityResponse, ReviewSort, ReviewSummariesResponse,
} from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { ReviewsRateLimitService } from './reviews-rate-limit.service';
import { ReviewsService } from './reviews.service';

import { isReviewRating } from './reviews.validation';
import { adminEntrySchema, expectedVersionSchema, publicReviewListSchema, ratingSchema, reviewInputSchema } from './reviews.openapi';

const ReviewRating = () => ValidateBy({
  name: 'reviewRating',
  validator: { validate: isReviewRating, defaultMessage: () => 'rating must be between 1 and 5 with at most one decimal place' },
});
const parseRatingQuery = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && /^[1-5](?:\.\d)?$/u.test(value) ? Number(value) : value;

const ID = /^[A-Za-z0-9_-]{1,64}$/u;
const SLUG = /^[\p{L}\p{N}_-]{1,250}$/u;
const pipe = (expectedType: new () => object) => new ValidationPipe({ expectedType, whitelist: true, forbidNonWhitelisted: true, transform: true });
// The compiled class declares every optional field as an own `undefined` property, and the global
// pipe hands the route pipe such an instance. An absent filter must stay absent: `Number(undefined)`
// is NaN, which `@IsOptional()` does not skip, and the unfiltered Admin list was rejected with 400.
export const optionalInteger = ({ value }: { value: unknown }): unknown => (value === undefined || value === null ? undefined : Number(value));

class ReviewBody {
  @ReviewRating() rating!: number;
  @IsOptional() @IsString() @MaxLength(400) title!: string | null;
  @IsString() @MaxLength(4000) body!: string;
}
class UpdateReviewBody extends ReviewBody { @IsInt() @Min(1) expectedVersion!: number; }
class AdminEntryBody extends ReviewBody {
  @IsString() @MaxLength(99) displayName!: string;
}
class AdminCreateBody extends AdminEntryBody {
  @Matches(ID) productId!: string;
  @IsOptional() @IsBoolean() draft?: boolean;
}
class AdminEditBody extends AdminEntryBody {
  @IsInt() @Min(1) expectedVersion!: number;
}
class AdminVerifyBody {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsOptional() @IsString() @MaxLength(200) offlineReference?: string | null;
  @IsBoolean() verified!: boolean;
}
class ProductOptionsQuery {
  @IsString() @MaxLength(100) q!: string;
}
class PageQuery {
  @IsOptional() @Transform(optionalInteger) @IsInt() @Min(1) @Max(100_000) page = 1;
}
class ModerateBody {
  @IsIn(['approve', 'reject', 'hide']) action!: 'approve' | 'reject' | 'hide';
  @IsInt() @Min(1) expectedVersion!: number;
  @IsOptional() @IsString() @MaxLength(1000) note!: string | null;
}
class ReplyBody {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsOptional() @IsString() @MaxLength(4000) reply!: string | null;
}
export class PublicQuery {
  @IsOptional() @Transform(optionalInteger) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @IsIn(['newest', 'highest', 'lowest']) sort: ReviewSort = 'newest';
}
export class AdminQuery {
  @IsOptional() @Transform(optionalInteger) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @IsIn(['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'HIDDEN']) status?: ProductReviewStatus;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Matches(ID) productId?: string;
  @IsOptional() @Transform(parseRatingQuery) @ReviewRating() rating?: number;
  @IsOptional() @Matches(ID) customerId?: string;
  @IsOptional() @IsIn(['CUSTOMER_ONLINE', 'ADMIN_ENTERED_OFFLINE', 'LEGACY_UNKNOWN']) source?: ProductReviewSource;
  @IsOptional() @IsIn(['true', 'false']) verified?: 'true' | 'false';
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
}
class SlugParam { @Matches(SLUG) slug!: string; }
class IdParam { @Matches(ID) id!: string; }

@Controller({ path: 'reviews', version: '1' })
export class ReviewsController {
  constructor(
    @Inject(ReviewsService) private readonly service: ReviewsService,
    @Inject(ReviewsRateLimitService) private readonly limiter: ReviewsRateLimitService,
  ) {}

  // ── Public ──────────────────────────────────────────────────────────────

  @Get('summaries')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Rating aggregates for up to 100 products (listing cards)' })
  async summaries(@Query('ids') ids?: string): Promise<ReviewSummariesResponse> {
    const list = [...new Set((ids ?? '').split(',').map(id => id.trim()).filter(Boolean))];
    if (list.length === 0 || list.length > 100 || list.some(id => !ID.test(id))) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'ids must be 1 to 100 valid product ids.' });
    return { data: { items: await this.service.summaryItems(list) } };
  }

  @Get('products/:slug')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Approved reviews and rating summary of one product' })
  @ApiParam({ name: 'slug' })
  @ApiOkResponse({ schema: publicReviewListSchema })
  async list(@Param(pipe(SlugParam)) params: SlugParam, @Query(pipe(PublicQuery)) query: PublicQuery): Promise<PublicReviewListResponse> {
    return { data: await this.service.listPublic(params.slug, query.page, query.sort) };
  }

  // ── Customer (ownership always comes from the session) ────────────────────

  @Get('products/:slug/me')
  @ApiBearerAuth('access-token') @RequireAuthentication('CUSTOMER_OTP') @RequireLiveSession() @Header('Cache-Control', 'no-store') @Header('Pragma', 'no-cache')
  @ApiOperation({ summary: 'Whether the signed-in customer may review this product, and their own review' })
  async eligibility(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(SlugParam)) params: SlugParam): Promise<ReviewEligibilityResponse> {
    return { data: await this.service.eligibility(principal.userId, params.slug) };
  }

  @Post('products/:slug')
  @ApiBearerAuth('access-token') @RequireAuthentication('CUSTOMER_OTP') @RequireLiveSession() @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Submit a verified-purchase review; it stays private until a moderator approves it' })
  @ApiParam({ name: 'slug' })
  @ApiBody({ schema: reviewInputSchema })
  async create(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(SlugParam)) params: SlugParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(ReviewBody)) body: ReviewBody): Promise<OwnReviewResponse> {
    await this.limiter.enforceWrite(principal.userId);
    return { data: { review: await this.service.create(principal.userId, getRequestId(), params.slug, body, normalizeIdempotencyKey(key)) } };
  }

  @Put('mine/:id')
  @ApiBearerAuth('access-token') @RequireAuthentication('CUSTOMER_OTP') @RequireLiveSession() @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Edit own review; it returns to moderation' })
  @ApiParam({ name: 'id' })
  @ApiBody({ schema: { ...reviewInputSchema, required: [...reviewInputSchema.required, 'expectedVersion'], properties: { ...reviewInputSchema.properties, expectedVersion: expectedVersionSchema } } })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(IdParam)) params: IdParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(UpdateReviewBody)) body: UpdateReviewBody): Promise<OwnReviewResponse> {
    await this.limiter.enforceWrite(principal.userId);
    return { data: { review: await this.service.updateOwn(principal.userId, getRequestId(), params.id, body.expectedVersion, body, normalizeIdempotencyKey(key)) } };
  }

  // ── Staff ───────────────────────────────────────────────────────────────

  @Get('admin')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.read') @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'rating', required: false, schema: ratingSchema })
  async adminList(@Query(pipe(AdminQuery)) query: AdminQuery): Promise<AdminReviewListResponse> {
    const { from: start, to: end, verified, ...filters } = query;
    const from = start ? new Date(start) : undefined;
    const to = end ? new Date(end) : undefined;
    if (from && to && from >= to) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The date range is invalid.' });
    return { data: await this.service.listAdmin({ ...filters, q: query.q?.trim() || undefined, from, to, verified: verified === undefined ? undefined : verified === 'true' }) };
  }

  @Get('admin/products')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.read') @Header('Cache-Control', 'no-store')
  async productOptions(@Query(pipe(ProductOptionsQuery)) query: ProductOptionsQuery): Promise<ReviewProductOptionsResponse> {
    return { data: { items: await this.service.productOptions(query.q.trim()) } };
  }

  @Get('admin/:id/history')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.read') @Header('Cache-Control', 'no-store')
  async history(@Param(pipe(IdParam)) params: IdParam, @Query(pipe(PageQuery)) query: PageQuery): Promise<ReviewHistoryResponse> {
    return { data: await this.service.history(params.id, query.page) };
  }

  @Post('admin')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.moderate') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: { ...adminEntrySchema, required: [...adminEntrySchema.required, 'productId'], properties: { ...adminEntrySchema.properties, productId: { type: 'string' }, draft: { type: 'boolean', default: false } } } })
  async createAdmin(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Body(pipe(AdminCreateBody)) body: AdminCreateBody): Promise<AdminReviewResponse> {
    return { data: { review: await this.service.createAdmin(principal.userId, getRequestId(), body, normalizeIdempotencyKey(key)) } };
  }

  @Put('admin/:id')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.moderate') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiParam({ name: 'id' })
  @ApiBody({ schema: { ...adminEntrySchema, required: [...adminEntrySchema.required, 'expectedVersion'], properties: { ...adminEntrySchema.properties, expectedVersion: expectedVersionSchema } } })
  async editAdmin(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(IdParam)) params: IdParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(AdminEditBody)) body: AdminEditBody): Promise<AdminReviewResponse> {
    return { data: { review: await this.service.editAdmin(principal.userId, getRequestId(), params.id, body, normalizeIdempotencyKey(key)) } };
  }

  @Put('admin/:id/purchase-verification')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.moderate') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiParam({ name: 'id' })
  @ApiBody({ schema: { type: 'object', additionalProperties: false, required: ['verified', 'expectedVersion'], properties: {
    expectedVersion: expectedVersionSchema, verified: { type: 'boolean' }, offlineReference: { type: 'string', nullable: true, maxLength: 200 },
  } } })
  async verifyAdmin(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(IdParam)) params: IdParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(AdminVerifyBody)) body: AdminVerifyBody): Promise<AdminReviewResponse> {
    return { data: { review: await this.service.verifyAdmin(principal.userId, getRequestId(), params.id, { ...body, offlineReference: body.offlineReference ?? null }, normalizeIdempotencyKey(key)) } };
  }

  @Get('admin/:id')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.read') @Header('Cache-Control', 'no-store')
  async adminRead(@Param(pipe(IdParam)) params: IdParam): Promise<AdminReviewResponse> { return { data: { review: await this.service.getAdmin(params.id) } }; }

  @Post('admin/:id/moderate')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.moderate') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async moderate(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(IdParam)) params: IdParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(ModerateBody)) body: ModerateBody): Promise<AdminReviewResponse> {
    return { data: { review: await this.service.moderate(principal.userId, getRequestId(), params.id, body, normalizeIdempotencyKey(key)) } };
  }

  @Post('admin/:id/reply')
  @ApiBearerAuth('access-token') @RequireAuthentication('STAFF_MFA') @RequireLiveSession() @RequirePermission('reviews.moderate') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async reply(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(IdParam)) params: IdParam, @Headers('idempotency-key') key: string | undefined, @Body(pipe(ReplyBody)) body: ReplyBody): Promise<AdminReviewResponse> {
    return { data: { review: await this.service.reply(principal.userId, getRequestId(), params.id, body, normalizeIdempotencyKey(key)) } };
  }
}
