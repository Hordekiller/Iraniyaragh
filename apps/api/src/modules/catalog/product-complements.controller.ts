import { Body, Controller, Get, Header, Headers, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsString, Length, Min } from 'class-validator';
import type { ProductComplementsAdminResponse, ProductComplementsResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { MAX_PRODUCT_COMPLEMENTS, ProductComplementsService } from './product-complements.service';

class ProductComplementsUpdateDto {
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) expectedVersion!: number;
  @ApiProperty({ type: [String], maxItems: MAX_PRODUCT_COMPLEMENTS })
  @IsArray() @ArrayMaxSize(MAX_PRODUCT_COMPLEMENTS) @ArrayUnique() @IsString({ each: true }) @Length(1, 128, { each: true })
  productIds!: string[];
}

const summarySchema = {
  type: 'object',
  required: ['id', 'slug', 'name'],
  properties: { id: { type: 'string' }, slug: { type: 'string' }, name: { type: 'string' } },
};
const itemsSchema = { type: 'array', maxItems: MAX_PRODUCT_COMPLEMENTS, items: summarySchema };
const adminSchema = {
  type: 'object',
  required: ['data'],
  properties: { data: {
    type: 'object', required: ['config'],
    properties: { config: {
      type: 'object', required: ['version', 'items'],
      properties: { version: { type: 'integer', minimum: 0 }, items: itemsSchema },
    } },
  } },
};

@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
export class ProductComplementsController {
  constructor(private readonly complements: ProductComplementsService) {}

  @Get('products/:idOrSlug/complements')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: {
    type: 'object', required: ['data'],
    properties: { data: { type: 'object', required: ['items'], properties: { items: itemsSchema } } },
  } })
  async publicList(@Param('idOrSlug') idOrSlug: string): Promise<ProductComplementsResponse> {
    return { data: { items: await this.complements.readPublic(idOrSlug) } };
  }

  @Get('admin/products/:id/complements')
  @Header('Cache-Control', 'private, no-store')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.read')
  @ApiOkResponse({ schema: adminSchema })
  async getAdmin(@Param('id') id: string): Promise<ProductComplementsAdminResponse> {
    return { data: { config: await this.complements.readAdmin(id) } };
  }

  @Put('admin/products/:id/complements')
  @ApiBearerAuth('access-token')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('catalog.write')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ schema: adminSchema })
  async replace(
    @Param('id') id: string,
    @CurrentPrincipal() principal: AuthPrincipalContext,
    @Headers('idempotency-key') key: string,
    @Body() input: ProductComplementsUpdateDto,
  ): Promise<ProductComplementsAdminResponse> {
    return { data: { config: await this.complements.replace(id, principal.userId, key, input) } };
  }
}
