import { Body,Controller,Get,Header,Headers,HttpCode,Inject,Param,Post } from '@nestjs/common';
import { ApiBearerAuth,ApiHeader,ApiOperation,ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal,RequireAuthentication,RequireFreshAuthentication,RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { ShippingTariffReviewService } from './shipping-tariff-review.service';

@ApiTags('shipping-tariff-independent-review')
@ApiBearerAuth('access-token')
@Controller({path:'settings/admin/shipping-tariff-reviews',version:'1'})
@RequireAuthentication('STAFF_MFA')
@RequirePermission('shipping.tariffs.review')
export class ShippingTariffReviewController{
  constructor(@Inject(ShippingTariffReviewService) private readonly service:ShippingTariffReviewService){}
  @Get(':id') @Header('Cache-Control','no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Inspect exact latest sealed tariff evidence without activating or verifying provider rate'})
  inspect(@CurrentPrincipal() principal:AuthPrincipalContext,@Param('id') id:string){return this.service.inspect(id,principal.userId);}
  @Post(':id') @HttpCode(200) @Header('Cache-Control','no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({name:'Idempotency-Key',required:true})
  @ApiOperation({summary:'Append independently authorized tariff approval or retirement evidence; never activate provider or checkout'})
  review(@CurrentPrincipal() principal:AuthPrincipalContext,@Param('id') id:string,@Headers('idempotency-key') key:string|undefined,@Body() input:unknown){
    return this.service.review(id,input,{actorId:principal.userId,requestId:getRequestId(),idempotencyKey:normalizeIdempotencyKey(key)});
  }
}
