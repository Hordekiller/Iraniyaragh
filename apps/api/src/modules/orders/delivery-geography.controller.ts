import { Body, Controller, Get, Header, Headers, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import type { DeliveryGeographyUpdate } from '@iranyaragh/contracts';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { getRequestId } from '../../common/request-context';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { DeliveryGeographyService } from './delivery-geography.service';

const id: SchemaObject = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$' };
const name: SchemaObject = { type: 'string', maxLength: 100 };
const version: SchemaObject = { type: 'integer', minimum: 0 };
const sourceUrl: SchemaObject = { type: 'string', format: 'uri', maxLength: 500 };
const object = (properties: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object', required: Object.keys(properties), properties,
});
const provinces: SchemaObject = { type: 'array', maxItems: 64, items: object({
  id, name, code: { type: 'string', pattern: '^[A-Z0-9_-]{1,32}$' },
  cities: { type: 'array', maxItems: 1000, items: { ...object({ id, name, county: name }), required: ['id', 'name'] } },
}) };
const publicSchema = object({ data: object({ version, provinces }) });
const adminSchema = object({ data: object({ version, provinces, sourceUrl: { ...sourceUrl, nullable: true } }) });

@ApiTags('delivery-geography')
@Controller({ path: 'checkout/destinations', version: '1' })
export class DeliveryGeographyController {
  constructor(private readonly geography: DeliveryGeographyService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({ schema: publicSchema })
  async current() {
    const { version: currentVersion, provinces: destinations } = await this.geography.current();
    return { data: { version: currentVersion, provinces: destinations } };
  }

  @Get('admin')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @Header('Cache-Control', 'private, no-store')
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ schema: adminSchema })
  async readAdmin() {
    return { data: await this.geography.current() };
  }

  @Put('admin')
  @RequireAuthentication('STAFF_MFA')
  @RequirePermission('settings.manage')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiBearerAuth('access-token')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: object({ expectedVersion: version, sourceUrl, provinces }) })
  @ApiOkResponse({ schema: adminSchema })
  async publish(@CurrentPrincipal() staff: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined,
    @Body() input: DeliveryGeographyUpdate) {
    return { data: await this.geography.publish(staff.userId, getRequestId(), normalizeIdempotencyKey(key), input) };
  }
}
