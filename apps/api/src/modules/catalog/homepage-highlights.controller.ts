import { Body, Controller, Get, Header, Headers, Inject, Put, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader } from '@nestjs/swagger';
import type { HomepageHighlightsPublicResponse, HomepageHighlightsAdminResponse } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { HighlightsUpdateDto } from './homepage-highlights.dto';
import { HomepageHighlightsService } from './homepage-highlights.service';

@Controller({ path:'catalog/homepage-highlights', version:'1' })
export class HomepageHighlightsController {
  constructor(@Inject(HomepageHighlightsService) private readonly service:HomepageHighlightsService) {}
  @Get()
  @Header('Cache-Control','no-store')
  async publicConfig():Promise<HomepageHighlightsPublicResponse> { return {data:await this.service.readPublic()}; }
  @Get('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control','no-store')
  async adminConfig():Promise<HomepageHighlightsAdminResponse> { return {data:{config:await this.service.readAdmin()}}; }
  @Put('admin')
  @ApiBody({type:HighlightsUpdateDto})
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({name:'Idempotency-Key',required:true})
  @Header('Cache-Control','no-store')
  async update(@CurrentPrincipal() principal:AuthPrincipalContext,@Headers('idempotency-key') key:string | undefined,
    @Body(new ValidationPipe({expectedType:HighlightsUpdateDto,whitelist:true,forbidNonWhitelisted:true,transform:true})) input:HighlightsUpdateDto):Promise<HomepageHighlightsAdminResponse> {
    return {data:{config:await this.service.update(principal.userId,getRequestId(),input,normalizeIdempotencyKey(key))}};
  }
}
