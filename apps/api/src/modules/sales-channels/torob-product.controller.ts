import { Body, Controller, Header, Headers, HttpCode, Post, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { parseTorobProductRequest, verifyTorobProductToken } from './torob-product-protocol';
import { TorobProductService } from './torob-product.service';

function readHttpsUrl(raw: string | undefined, top: boolean) {
  try {
    const url = new URL(raw ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
        (!top || url.pathname === '/')) return url;
  } catch { /* fail closed */ }
  return null;
}

/** Separate partner protocol under the API prefix; no customer/account surface. */
@ApiExcludeController()
@Controller({ path: 'torob_api/v3/products', version: VERSION_NEUTRAL })
export class TorobProductController {
  constructor(private readonly config: ConfigService, private readonly products: TorobProductService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex')
  async fetch(@Body() body: unknown, @Headers('x-torob-token') token: unknown,
    @Headers('x-torob-token-version') version: unknown, @Headers('content-type') contentType: string | undefined,
    @Res({ passthrough: true }) response: Response) {
    const publicOrigin = readHttpsUrl(this.config.get<string>('PUBLIC_WEB_ORIGIN'), true);
    const mediaOrigin = readHttpsUrl(this.config.get<string>('PUBLIC_MEDIA_ORIGIN'), false);
    if (this.config.get('NODE_ENV') !== 'production' || this.config.get('TOROB_PRODUCT_API_ENABLED') !== 'true' || !publicOrigin || !mediaOrigin) {
      response.status(403);
      return { error: 'Product synchronization is disabled.' };
    }
    if (!verifyTorobProductToken(token, version, publicOrigin.host)) {
      response.status(401);
      return { error: 'Invalid authentication.' };
    }
    const request = contentType?.split(';')[0]?.trim().toLowerCase() === 'application/json'
      ? parseTorobProductRequest(body, publicOrigin.origin) : null;
    if (!request) {
      response.status(400);
      return { error: 'Invalid product request.' };
    }
    return this.products.products(request, publicOrigin.origin, mediaOrigin.href);
  }
}
