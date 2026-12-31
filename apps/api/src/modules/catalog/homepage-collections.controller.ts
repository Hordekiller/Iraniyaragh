import { Body, Controller, Get, Header, Headers, Inject, Put, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsString, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import type { HomepageBenefit, HomepageCollectionsConfig, HomepageCollectionsResponse } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { HomepageCollectionsService } from './homepage-collections.service';
import { homepageCollectionsSchemas } from './homepage-collections.openapi';

class HomepageCollectionSectionDto {
  @IsString() @MaxLength(128) @Matches(/^[A-Za-z0-9_-]+$/u) categoryId!: string;
  @IsIn(['NEWEST', 'BESTSELLING']) sortBy!: 'NEWEST' | 'BESTSELLING';
}

class HomepageBenefitDto implements HomepageBenefit {
  @IsIn(['consultation', 'local-online', 'project']) id!: HomepageBenefit['id'];
  @IsString() @MaxLength(60) title!: string;
  @IsString() @MaxLength(100) subtitle!: string;
  @IsIn(['/help', '/about', '/contact']) href!: HomepageBenefit['href'];
  @IsBoolean() enabled!: boolean;
}

class HomepageCollectionsUpdateDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsArray() @ArrayMaxSize(8) @ArrayUnique(section => section.categoryId) @ValidateNested({ each: true }) @Type(() => HomepageCollectionSectionDto) sections!: HomepageCollectionSectionDto[];
  @ValidateIf((_, value) => value !== undefined) @IsArray() @ArrayMinSize(3) @ArrayMaxSize(3) @ArrayUnique(item => item?.id) @ValidateNested({ each: true }) @Type(() => HomepageBenefitDto) benefits?: HomepageBenefitDto[];
}

@ApiTags('homepage-collections')
@Controller({ path: 'catalog/homepage-collections', version: '1' })
export class HomepageCollectionsController {
  constructor(@Inject(HomepageCollectionsService) private readonly service: HomepageCollectionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read public category carousel selections for the storefront homepage' })
  @ApiOkResponse({ schema: homepageCollectionsSchemas.response })
  async publicConfig(): Promise<HomepageCollectionsResponse> { return { data: { config: await this.service.read() } }; }

  @Get('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: homepageCollectionsSchemas.response })
  @ApiResponse({ status: 401, schema: homepageCollectionsSchemas.unauthorized })
  @ApiResponse({ status: 403, schema: homepageCollectionsSchemas.forbidden })
  async adminConfig(): Promise<HomepageCollectionsResponse> { return { data: { config: await this.service.read() } }; }

  @Put('admin')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: homepageCollectionsSchemas.body })
  @ApiOkResponse({ schema: homepageCollectionsSchemas.response })
  @ApiResponse({ status: 400, schema: homepageCollectionsSchemas.invalid })
  @ApiResponse({ status: 401, schema: homepageCollectionsSchemas.unauthorized })
  @ApiResponse({ status: 403, schema: homepageCollectionsSchemas.forbidden })
  @ApiResponse({ status: 409, schema: homepageCollectionsSchemas.conflict })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined,
    @Body(new ValidationPipe({ expectedType: HomepageCollectionsUpdateDto, whitelist: true, forbidNonWhitelisted: true, transform: true })) input: HomepageCollectionsUpdateDto): Promise<HomepageCollectionsResponse> {
    const config: HomepageCollectionsConfig = await this.service.update(principal.userId, getRequestId(), input, normalizeIdempotencyKey(key));
    return { data: { config } };
  }
}
