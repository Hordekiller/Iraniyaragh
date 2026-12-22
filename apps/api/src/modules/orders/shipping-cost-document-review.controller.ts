import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { ShippingCostDocumentReviewService } from './shipping-cost-document-review.service';
import { documentReviewSchemas } from './shipping-cost-document-review.openapi';

@ApiTags('shipping-document-review')
@ApiBearerAuth('access-token')
@Controller({path:'orders/admin/:id/shipping-measurements/:revision/document-review',version:'1'})
@RequireAuthentication('STAFF_MFA')
@RequirePermission('shipping.costs.attest')
@ApiParam({name:'id',type:String})
@ApiParam({name:'revision',schema:{type:'integer',minimum:1}})
@ApiResponse({status:400,schema:documentReviewSchemas.error})
@ApiResponse({status:401,schema:documentReviewSchemas.error})
@ApiResponse({status:403,schema:documentReviewSchemas.error})
@ApiResponse({status:404,schema:documentReviewSchemas.error})
@ApiResponse({status:409,schema:documentReviewSchemas.error})
@ApiResponse({status:500,schema:documentReviewSchemas.error})
export class ShippingCostDocumentReviewController{
  constructor(@Inject(ShippingCostDocumentReviewService) private readonly documents:ShippingCostDocumentReviewService){}
  @Get() @Header('Cache-Control','no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Read private documentary evidence for independent review; not provider verification'})
  @ApiOkResponse({schema:documentReviewSchemas.detail})
  read(@Param('id') id:string,@Param('revision') revision:string){return this.documents.read(id,revision);}
  @Post() @HttpCode(200) @Header('Cache-Control','no-store') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Append independent staff attestation or rejection; does not observe or adjust customer finance'})
  @ApiBody({schema:documentReviewSchemas.input})
  @ApiHeader({name:'Idempotency-Key',required:true})
  @ApiOkResponse({schema:documentReviewSchemas.command})
  record(@CurrentPrincipal() principal:AuthPrincipalContext,@Param('id') id:string,@Param('revision') revision:string,@Headers('idempotency-key') key:string|undefined,@Body() input:unknown){
    return this.documents.record(id,revision,input,{actorId:principal.userId,requestId:getRequestId(),idempotencyKey:normalizeIdempotencyKey(key)});
  }
}
