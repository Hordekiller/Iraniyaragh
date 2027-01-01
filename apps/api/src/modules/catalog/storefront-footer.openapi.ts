import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { FOOTER_GROUPS, FOOTER_ROUTES } from '@iranyaragh/contracts/storefront-footer.cjs';
import { failureError } from '../orders/order-openapi-schemas';

const label: SchemaObject = { type: 'string', minLength: 2, maxLength: 60 };
const quickLink: SchemaObject = { type: 'object', additionalProperties: false, required: ['route', 'label', 'group', 'enabled'], properties: {
  route: { type: 'string', enum: [...FOOTER_ROUTES] }, group: { type: 'string', enum: [...FOOTER_GROUPS] }, label, enabled: { type: 'boolean' },
} };
const external = (description: string): SchemaObject => ({ type: 'object', additionalProperties: false, required: ['label', 'url', 'enabled'], properties: {
  label, url: { type: 'string', maxLength: 700, description }, enabled: { type: 'boolean' },
} });
const properties = {
  groups: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['id','label'], properties: { id: { type: 'string', enum: [...FOOTER_GROUPS] }, label } } } satisfies SchemaObject,
  quickLinks: { type: 'array', minItems: 15, maxItems: 15, items: quickLink, description: 'Ordered fixed route allowlist; each route exactly once.' } satisfies SchemaObject,
  directions: external('Empty when disabled, or an HTTPS URL on an allowed map provider. The store never fetches the URL.'),
  androidApp: external('Empty when disabled, or exact HTTPS Myket listing for com.iraniyaragh.app.'),
};
const publicConfig: SchemaObject = { type: 'object', required: ['groups','quickLinks','directions','androidApp'], additionalProperties: false, properties };
const adminConfig: SchemaObject = { type: 'object', required: ['groups','quickLinks','directions','androidApp','version','updatedAt'], properties: {
  ...properties, version: { type: 'integer', minimum: 0 }, updatedAt: { type: 'string', format: 'date-time', nullable: true },
} };
export const footerSchemas = {
  body: { ...publicConfig, required: ['groups','quickLinks','directions','androidApp','expectedVersion'], properties: { ...properties, expectedVersion: { type: 'integer', minimum: 0 } } },
  publicResponse: { type: 'object', required: ['data'], properties: { data: publicConfig } } satisfies SchemaObject,
  adminResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['config'], properties: { config: adminConfig } } } } satisfies SchemaObject,
  invalid: failureError(['INVALID_FOOTER'], 400),
  unauthorized: failureError(['AUTH_SESSION_INVALID','AUTH_REAUTHENTICATION_REQUIRED'], 401),
  forbidden: failureError(['FORBIDDEN'], 403),
  conflict: failureError(['STALE_VERSION'], 409),
};
