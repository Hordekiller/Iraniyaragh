import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import type { Request } from 'express';
import { RateLimitService } from '../auth/rate-limit.service';
import { OTP_REQUEST_IP_FALLBACK } from '../auth/customer-otp.service';
import { NewsletterUnsubscribeService } from './newsletter-unsubscribe.service';

class NewsletterUnsubscribeDto {
  @ApiProperty({ pattern: '^[A-Za-z0-9_-]{43}$', writeOnly: true })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/u)
  token!: string;
}

@ApiTags('newsletter')
@Controller({ path: 'notifications/newsletter/unsubscribe', version: '1' })
export class NewsletterUnsubscribeController {
  constructor(private readonly service: NewsletterUnsubscribeService, private readonly limits: RateLimitService) {}

  // No GET mutation: email/SMS previews or web crawlers cannot withdraw consent.
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOkResponse({ schema: { type: 'object', required: ['data'], properties: {
    data: { type: 'object', required: ['processed'], properties: { processed: { type: 'boolean', enum: [true] } } },
  } } })
  @ApiResponse({ status: 429, description: 'Rate limited; Retry-After.' })
  async revoke(@Body() input: NewsletterUnsubscribeDto, @Req() request: Request) {
    await this.limits.enforce({ dimension: 'newsletter-unsubscribe:ip',
      value: typeof request.ip === 'string' && request.ip.trim() !== '' ? request.ip : OTP_REQUEST_IP_FALLBACK, context: 'ip' });
    return { data: await this.service.revoke(input.token) };
  }
}
