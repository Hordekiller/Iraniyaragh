import { BadRequestException, Body, Controller, Get, Header, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { SupportChatImageService } from './support-chat-images';
import { requireSupportOperator } from './support-chat-staff.controller';

function privateHeaders(response?: Response) {
  response?.setHeader('Cache-Control', 'private, no-store');
  response?.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
}

// Private, commissioned web surfaces only; not a public commerce API contract.
@ApiExcludeController()
@Controller({ path: 'customers/me/support-chat/images', version: '1' })
@RequireAuthentication('CUSTOMER_OTP')
@RequireLiveSession()
export class SupportChatImageCustomerController {
  constructor(@Inject(SupportChatImageService) private readonly images: SupportChatImageService) {}

  @Post()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  async append(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() body: unknown, @Query() query: Record<string, unknown> = {}, @Res({ passthrough: true }) response?: Response) {
    if (Object.keys(query).length) throw new BadRequestException();
    privateHeaders(response);
    return { data: { message: await this.images.append(principal.userId, body) } };
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async read(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('id') id: string, @Query() query: Record<string, unknown> = {}, @Res({ passthrough: true }) response?: Response) {
    if (Object.keys(query).length) throw new BadRequestException();
    privateHeaders(response);
    return { data: await this.images.ownerImage(principal.userId, id) };
  }
}

@ApiExcludeController()
@Controller({ path: 'support-chat/admin', version: '1' })
@RequireAuthentication('STAFF_MFA')
@RequireLiveSession()
export class SupportChatImageStaffController {
  constructor(@Inject(SupportChatImageService) private readonly images: SupportChatImageService) {}

  @Get(':threadId/images/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @RequirePermission('customers.read')
  async read(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('threadId') threadId: string, @Param('id') id: string, @Query() query: Record<string, unknown> = {}, @Res({ passthrough: true }) response?: Response) {
    requireSupportOperator(principal);
    if (Object.keys(query).length) throw new BadRequestException();
    privateHeaders(response);
    return { data: await this.images.staffImage(principal.userId, threadId, id) };
  }
}
