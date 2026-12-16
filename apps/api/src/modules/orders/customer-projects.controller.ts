import { Body, Controller, Delete, Get, Header, Headers, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import type { CartResponse, CustomerProjectResponse, CustomerProjectsResponse } from '@iranyaragh/contracts';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { MAX_CART_LINES, MAX_CART_QUANTITY } from './cart.constants';
import { cartIdempotencyHeader } from './cart-http';
import { openApiCart } from './cart.openapi';
import { CartService } from './cart.service';
import { CustomerProjectsService } from './customer-projects.service';

class SaveProjectDto {
  @ApiProperty({ minLength: 1, maxLength: 100 }) @IsString() @Length(1, 100) title!: string;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) cartVersion!: number;
}

class ProjectItemDto {
  @ApiProperty() @IsString() @Length(1, 191) variantId!: string;
  @ApiProperty({ minimum: 1, maximum: MAX_CART_QUANTITY })
  @IsInt() @Min(1) @Max(MAX_CART_QUANTITY) quantity!: number;
}

class CreateProjectDto {
  @ApiProperty({ minLength: 1, maxLength: 100 }) @IsString() @Length(1, 100) title!: string;
  @ApiProperty({ type: [ProjectItemDto], maxItems: MAX_CART_LINES })
  @IsArray() @ArrayMaxSize(MAX_CART_LINES) @ValidateNested({ each: true }) @Type(() => ProjectItemDto)
  items!: ProjectItemDto[];
}

class ProjectVersionDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion!: number;
}
class DuplicateProjectDto extends ProjectVersionDto {
  @ApiProperty({ minLength: 1, maxLength: 100 }) @IsString() @Length(1, 100) title!: string;
}
class UpdateProjectDto extends DuplicateProjectDto {
  @ApiProperty({ type: [ProjectItemDto], maxItems: MAX_CART_LINES })
  @IsArray() @ArrayMaxSize(MAX_CART_LINES) @ValidateNested({ each: true }) @Type(() => ProjectItemDto)
  items!: ProjectItemDto[];
}

const projectSchema = {
  type: 'object',
  required: ['id', 'title', 'version', 'updatedAt', 'items'],
  properties: {
    id: { type: 'string' }, title: { type: 'string' }, version: { type: 'integer' },
    updatedAt: { type: 'string', format: 'date-time' },
    items: { type: 'array', maxItems: MAX_CART_LINES, items: {
      type: 'object', required: ['variantId', 'quantity', 'sku', 'title', 'productSlug'],
      properties: {
        variantId: { type: 'string' }, quantity: { type: 'integer' }, sku: { type: 'string' },
        title: { type: 'string' }, productSlug: { type: 'string', nullable: true },
      },
    } },
  },
};
const projectIdempotencyHeader = { name: 'Idempotency-Key', required: true, schema: { type: 'string', minLength: 8, maxLength: 96 } };
const projectEnvelope = {
  type: 'object', required: ['data'],
  properties: { data: { type: 'object', required: ['project'], properties: { project: projectSchema } } },
};

@ApiTags('customer-projects')
@ApiBearerAuth('access-token')
@Controller({ path: 'customers/me/projects', version: '1' })
@RequireAuthentication('CUSTOMER_OTP')
@RequireLiveSession()
export class CustomerProjectsController {
  constructor(private readonly projects: CustomerProjectsService, private readonly cart: CartService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ schema: {
    type: 'object', required: ['data'],
    properties: { data: { type: 'object', required: ['projects'], properties: { projects: { type: 'array', items: projectSchema } } } },
  } })
  async list(@CurrentPrincipal() principal: AuthPrincipalContext): Promise<CustomerProjectsResponse> {
    return { data: { projects: await this.projects.list(principal.userId) } };
  }

  @Post()
  @ApiHeader(projectIdempotencyHeader)
  @ApiCreatedResponse({ schema: projectEnvelope })
  async save(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Body() input: SaveProjectDto): Promise<CustomerProjectResponse> {
    return { data: { project: await this.projects.save(principal.userId, key, input) } };
  }

  @Post('named')
  @ApiHeader(projectIdempotencyHeader)
  @ApiCreatedResponse({ schema: projectEnvelope })
  async create(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Body() input: CreateProjectDto): Promise<CustomerProjectResponse> {
    return { data: { project: await this.projects.create(principal.userId, key, input) } };
  }

  @Post(':id/duplicate')
  @ApiHeader(projectIdempotencyHeader)
  @ApiCreatedResponse({ schema: projectEnvelope })
  async duplicate(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() input: DuplicateProjectDto): Promise<CustomerProjectResponse> {
    return { data: { project: await this.projects.duplicate(principal.userId, id, key, input) } };
  }

  @Put(':id')
  @ApiHeader(projectIdempotencyHeader)
  @ApiOkResponse({ schema: projectEnvelope })
  async update(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() input: UpdateProjectDto): Promise<CustomerProjectResponse> {
    return { data: { project: await this.projects.update(principal.userId, id, key, input) } };
  }

  @Delete(':id')
  @ApiHeader(projectIdempotencyHeader)
  @ApiOkResponse({ schema: {
    type: 'object', required: ['data'],
    properties: { data: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  } })
  async remove(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() input: ProjectVersionDto) {
    return { data: await this.projects.remove(principal.userId, id, key, input.expectedVersion) };
  }

  @Post(':id/cart')
  @ApiHeader(cartIdempotencyHeader())
  @ApiCreatedResponse({ schema: openApiCart.response })
  addToCart(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string,
    @Param('id') id: string, @Body() input: ProjectVersionDto): Promise<CartResponse> {
    return this.cart.addProjectForUser(principal.userId, id, input.expectedVersion, key);
  }
}
