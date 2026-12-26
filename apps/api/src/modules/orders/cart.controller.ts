import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { CartResponse, PublicBundleOffersResponse, PublicBundlePreviewResponse, TradeQuickOrderCommit, TradeQuickOrderInput, TradeQuickOrderPreviewResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { CartLineDto, PublicBundleCommitDto, PublicBundleReferenceDto } from './cart.dto';
import {
  cartIdempotencyHeader,
  normalizeCartIdempotencyKey,
  normalizeCartOrderId,
  normalizeCartVariantId,
} from './cart-http';
import { openApiPublicBundle } from './public-bundle.openapi';
import { openApiCart } from './cart.openapi';
import { openApiTradeQuickOrder } from './trade-quick-order.openapi';
import { CartService } from './cart.service';

@ApiTags('cart')
@ApiBearerAuth('access-token')
@Controller({ path: 'cart', version: '1' })
@RequireAuthentication('CUSTOMER_OTP')
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Read the authenticated customer cart' })
  @ApiOkResponse({
    description:
      'Authoritative server-priced cart; a non-persisted empty cart has null id and updatedAt with version 0.',
    schema: openApiCart.response,
  })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 409, schema: openApiCart.failures.conflict })
  get(
    @CurrentPrincipal() principal: AuthPrincipalContext,
  ): Promise<CartResponse> {
    return this.cart.getForUser(principal.userId);
  }

  @Get('public-bundles')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'List explicitly approved bundle offers currently applicable to this customer cart' })
  @ApiOkResponse({ schema: openApiPublicBundle.offers })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiPublicBundle.notFound })
  @ApiResponse({ status: 409, schema: openApiPublicBundle.conflict })
  publicBundles(@CurrentPrincipal() principal: AuthPrincipalContext): Promise<PublicBundleOffersResponse> {
    return this.cart.listPublicBundlesForUser(principal.userId);
  }

  @Post('public-bundle/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Review current cart pricing and stock for one approved complete bundle' })
  @ApiBody({ schema: openApiPublicBundle.reference })
  @ApiOkResponse({ schema: openApiPublicBundle.preview })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiPublicBundle.notFound })
  @ApiResponse({ status: 409, schema: openApiPublicBundle.conflict })
  @ApiResponse({ status: 422, schema: openApiPublicBundle.stock })
  previewPublicBundle(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() input: PublicBundleReferenceDto): Promise<PublicBundlePreviewResponse> {
    return this.cart.previewPublicBundleForUser(principal.userId, input.promotionId, input.expectedVersion);
  }

  @Post('public-bundle')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Atomically add one approved complete bundle from this customer’s current preview' })
  @ApiHeader(cartIdempotencyHeader())
  @ApiBody({ schema: openApiPublicBundle.commit })
  @ApiOkResponse({ schema: openApiCart.response })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiPublicBundle.notFound })
  @ApiResponse({ status: 409, schema: openApiPublicBundle.conflict })
  @ApiResponse({ status: 422, schema: openApiPublicBundle.stock })
  commitPublicBundle(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined,
    @Body() input: PublicBundleCommitDto): Promise<CartResponse> {
    return this.cart.addPublicBundleForUser(principal.userId, input.promotionId, input.expectedVersion, input.previewKey, normalizeCartIdempotencyKey(key));
  }

  @Post('trade-quick-order/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: openApiTradeQuickOrder.request })
  @ApiOkResponse({ schema: openApiTradeQuickOrder.response })
  @ApiOperation({ summary: 'Price a multi-SKU addition for the current approved trade customer' })
  previewTradeQuickOrder(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() body: TradeQuickOrderInput): Promise<TradeQuickOrderPreviewResponse> {
    return this.cart.previewTradeQuickOrder(principal.userId, body);
  }

  @Post('trade-quick-order')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiHeader(cartIdempotencyHeader())
  @ApiBody({ schema: openApiTradeQuickOrder.commit })
  @ApiOkResponse({ schema: openApiCart.response })
  @ApiOperation({ summary: 'Atomically add every item from a current trade quick-order preview' })
  commitTradeQuickOrder(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: TradeQuickOrderCommit,
  ): Promise<CartResponse> {
    return this.cart.addTradeQuickOrder(principal.userId, body, normalizeCartIdempotencyKey(key));
  }

  @Post('reorder/:orderId')
  @ApiOperation({
    summary:
      'Add items from an owned prior purchase to the current cart atomically',
  })
  @ApiHeader(cartIdempotencyHeader())
  @ApiParam({
    name: 'orderId',
    schema: { type: 'string', minLength: 1, maxLength: 191 },
  })
  @ApiCreatedResponse({ schema: openApiCart.response })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiCart.failures.reorderNotFound })
  @ApiResponse({ status: 409, schema: openApiCart.failures.reorderConflict })
  @ApiResponse({
    status: 422,
    schema: openApiCart.failures.reorderUnprocessable,
  })
  reorder(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('orderId') orderId: string,
  ): Promise<CartResponse> {
    return this.cart.reorderForUser(
      principal.userId,
      normalizeCartOrderId(orderId),
      normalizeCartIdempotencyKey(key),
    );
  }

  @Post('lines')
  @ApiOperation({ summary: 'Add quantity to one authenticated cart line' })
  @ApiHeader(cartIdempotencyHeader())
  @ApiBody({ schema: openApiCart.mutationBody })
  @ApiCreatedResponse({ schema: openApiCart.response })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiCart.failures.notFound })
  @ApiResponse({ status: 409, schema: openApiCart.failures.conflict })
  @ApiResponse({ status: 422, schema: openApiCart.failures.unprocessable })
  add(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: CartLineDto,
  ): Promise<CartResponse> {
    return this.cart.addForUser(
      principal.userId,
      body,
      normalizeCartIdempotencyKey(key),
    );
  }

  @Put('lines/:variantId')
  @ApiOperation({ summary: 'Set the absolute quantity of one cart line' })
  @ApiHeader(cartIdempotencyHeader())
  @ApiParam({
    name: 'variantId',
    schema: { type: 'string', minLength: 1, maxLength: 191 },
  })
  @ApiBody({ schema: openApiCart.mutationBody })
  @ApiOkResponse({ schema: openApiCart.response })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 404, schema: openApiCart.failures.notFound })
  @ApiResponse({ status: 409, schema: openApiCart.failures.conflict })
  @ApiResponse({ status: 422, schema: openApiCart.failures.unprocessable })
  set(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('variantId') variantId: string,
    @Body() body: CartLineDto,
  ): Promise<CartResponse> {
    const normalizedVariantId = normalizeCartVariantId(variantId);
    if (body.variantId !== normalizedVariantId) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'variantId must match the request path.',
      });
    }
    return this.cart.setForUser(
      principal.userId,
      normalizedVariantId,
      body.quantity,
      normalizeCartIdempotencyKey(key),
    );
  }

  @Delete('lines/:variantId')
  @ApiOperation({ summary: 'Remove one authenticated cart line' })
  @ApiHeader(cartIdempotencyHeader())
  @ApiParam({
    name: 'variantId',
    schema: { type: 'string', minLength: 1, maxLength: 191 },
  })
  @ApiOkResponse({ schema: openApiCart.response })
  @ApiResponse({ status: 400, schema: openApiCart.failures.validation })
  @ApiResponse({ status: 401, schema: openApiCart.failures.unauthorized })
  @ApiResponse({ status: 403, schema: openApiCart.failures.forbidden })
  @ApiResponse({ status: 409, schema: openApiCart.failures.conflict })
  remove(
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string | undefined,
    @Param('variantId') variantId: string,
  ): Promise<CartResponse> {
    return this.cart.removeForUser(
      principal.userId,
      normalizeCartVariantId(variantId),
      normalizeCartIdempotencyKey(key),
    );
  }
}
