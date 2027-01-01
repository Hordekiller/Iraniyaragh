import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { failureError } from '../orders/order-openapi-schemas';

export const publicIdentitySchema: SchemaObject = {
  type: 'object', additionalProperties: false, required: ['footerTagline', 'organizationDescription'],
  properties: {
    footerTagline: { type: 'string', minLength: 2, maxLength: 100 },
    organizationDescription: { type: 'string', minLength: 2, maxLength: 240 },
  },
};
export const identitySchemas = {
  body: { type: 'object', additionalProperties: false, required: ['expectedVersion', 'identity'], properties: {
    expectedVersion: { type: 'integer', minimum: 0 },
    identity: { ...publicIdentitySchema, nullable: true, description: 'Null explicitly restores the original default copy.' },
  } } satisfies SchemaObject,
  response: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['config'], properties: {
    config: { type: 'object', required: ['identity', 'version', 'updatedAt'], properties: {
      identity: publicIdentitySchema, version: { type: 'integer', minimum: 0 }, updatedAt: { type: 'string', format: 'date-time', nullable: true },
    } },
  } } } } satisfies SchemaObject,
  invalid: failureError(['INVALID_IDENTITY'], 400),
  unauthorized: failureError(['AUTH_SESSION_INVALID', 'AUTH_REAUTHENTICATION_REQUIRED'], 401),
  forbidden: failureError(['FORBIDDEN'], 403),
  conflict: failureError(['STALE_VERSION'], 409),
};
