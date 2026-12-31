import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { failureError } from '../orders/order-openapi-schemas';

const section: SchemaObject = { type: 'object', additionalProperties: false, required: ['categoryId', 'sortBy'], properties: {
  categoryId: { type: 'string', minLength: 1, maxLength: 128 }, sortBy: { type: 'string', enum: ['NEWEST', 'BESTSELLING'] },
} };
const benefit: SchemaObject = { type: 'object', additionalProperties: false, required: ['id', 'title', 'subtitle', 'href', 'enabled'], properties: {
  id: { type: 'string', enum: ['consultation', 'local-online', 'project'] }, title: { type: 'string', minLength: 1, maxLength: 60 },
  subtitle: { type: 'string', minLength: 1, maxLength: 100 }, href: { type: 'string', enum: ['/help', '/about', '/contact'] }, enabled: { type: 'boolean' },
} };
const benefits: SchemaObject = { type: 'array', minItems: 3, maxItems: 3, items: benefit };
const config: SchemaObject = { type: 'object', required: ['version', 'sections', 'benefits', 'updatedAt'], properties: {
  version: { type: 'integer', minimum: 0 }, sections: { type: 'array', maxItems: 8, items: section }, benefits, updatedAt: { type: 'string', format: 'date-time', nullable: true },
} };
const response: SchemaObject = { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['config'], properties: { config } } } };

export const homepageCollectionsSchemas = {
  body: { type: 'object', additionalProperties: false, required: ['expectedVersion', 'sections'], properties: {
    expectedVersion: { type: 'integer', minimum: 0 }, sections: { type: 'array', maxItems: 8, items: section }, benefits,
  } } satisfies SchemaObject,
  response,
  invalid: failureError(['INVALID_REQUEST', 'INVALID_CATEGORY'], 400),
  unauthorized: failureError(['AUTH_SESSION_INVALID', 'AUTH_REAUTHENTICATION_REQUIRED'], 401),
  forbidden: failureError(['FORBIDDEN'], 403),
  conflict: failureError(['STALE_VERSION', 'IDEMPOTENCY_CONFLICT'], 409),
};
