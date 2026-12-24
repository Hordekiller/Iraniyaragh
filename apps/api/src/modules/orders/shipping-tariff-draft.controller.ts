import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { ShippingTariffDraftService } from './shipping-tariff-draft.service';
import { tariffSchemas } from './shipping-tariff-draft.openapi';

@ApiTags('shipping-tariff-evidence')
@ApiBearerAuth('access-token')
@Controller({path:'settings/admin/shipping-tariffs',version:'1'})
@RequireAuthentication('STAFF_MFA')
@ApiResponse({status:400,schema:tariffSchemas.error})
@ApiResponse({status:401,schema:tariffSchemas.error})
@ApiResponse({status:403,schema:tariffSchemas.error})
@ApiResponse({status:404,schema:tariffSchemas.error})
@ApiResponse({status:500,schema:tariffSchemas.error})
export class ShippingTariffDraftController{
  constructor(@Inject(ShippingTariffDraftService) private readonly tariffs:ShippingTariffDraftService){}
  @Get() @Header('Cache-Control','no-store') @RequirePermission('shipping.tariffs.read')
  @ApiOperation({summary:'List latest manual tariff evidence by family, including draft and retired heads'})
  @ApiQuery({name:'methodCode',required:true,schema:tariffSchemas.method})
  @ApiQuery({name:'afterPackageCode',required:false,type:String})
  @ApiQuery({name:'afterOriginProvinceId',required:false,type:String})
  @ApiQuery({name:'afterOriginCityId',required:false,type:String})
  @ApiQuery({name:'limit',required:false,type:Number,minimum:1,maximum:100})
  @ApiOkResponse({schema:tariffSchemas.list})
  list(@Query() raw:unknown){return this.tariffs.list(raw);}
  // Literal route precedes the parametric private detail.
  @Get('reference') @Header('Cache-Control','no-store') @RequirePermission('shipping.tariffs.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Resolve authoritative current draft references in a consistent read-only snapshot'})
  @ApiQuery({name:'methodCode',required:true,schema:tariffSchemas.method})
  @ApiQuery({name:'packageCode',required:true,type:String})
  @ApiQuery({name:'originProvinceId',required:true,type:String})
  @ApiQuery({name:'originCityId',required:true,type:String})
  @ApiOkResponse({schema:tariffSchemas.reference})
  @ApiResponse({status:409,schema:tariffSchemas.error})
  reference(@Query() raw:unknown){return this.tariffs.reference(raw);}
  @Get(':id') @Header('Cache-Control','no-store') @RequirePermission('shipping.tariffs.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Read private sealed tariff evidence including documentary references'})
  @ApiParam({name:'id',type:String})
  @ApiOkResponse({schema:tariffSchemas.detail})
  read(@Param('id') id:string){return this.tariffs.read(id);}
  @Post('draft') @HttpCode(200) @Header('Cache-Control','no-store') @RequirePermission('shipping.tariffs.manage') @RequireFreshAuthentication('STAFF_MFA')
  @ApiOperation({summary:'Append an inactive manual tariff draft; never approve or activate it'})
  @ApiBody({schema:tariffSchemas.draft})
  @ApiHeader({name:'Idempotency-Key',required:true})
  @ApiOkResponse({schema:tariffSchemas.command})
  @ApiResponse({status:409,schema:tariffSchemas.error})
  draft(@CurrentPrincipal() principal:AuthPrincipalContext,@Headers('idempotency-key') key:string|undefined,@Body() input:unknown){
    return this.tariffs.draft(input,{actorId:principal.userId,requestId:getRequestId(),idempotencyKey:normalizeIdempotencyKey(key)});
  }
}
