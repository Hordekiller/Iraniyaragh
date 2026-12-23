import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { failureError } from './order-openapi-schemas';
import { PACKAGE_CLASSES } from './shipping-package-catalog.validation';
const code: SchemaObject = { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,63}$' };
const revision: SchemaObject = { type: 'integer', minimum: 1, maximum: 2147483646 };
const positive: SchemaObject = { type: 'integer', minimum: 1, maximum: 2147483647 };
const reason: SchemaObject = { type: 'string', minLength: 1, maxLength: 500 };
const fields: Record<string, SchemaObject> = {
  title: { type: 'string', minLength: 1, maxLength: 120 },
  emptyWeightGrams: positive, innerLengthMm: positive, innerWidthMm: positive, innerHeightMm: positive,
  outerLengthMm: positive, outerWidthMm: positive, outerHeightMm: positive, maxGrossWeightGrams: positive,
  allowedClasses: { type: 'array', minItems: 1, maxItems: PACKAGE_CLASSES.length, uniqueItems: true, items: { type: 'string', enum: [...PACKAGE_CLASSES] } },
  protectsFragile: { type: 'boolean' },
  costRial: { type: 'string', nullable: true, pattern: '^(0|[1-9][0-9]{0,18})$', description: 'Exact nonnegative IRR decimal string or null when unknown; bounded to PostgreSQL signed BIGINT.' },
  measuredAt: { type: 'string', format: 'date-time' },
};
const viewRequired = [...Object.keys(fields), 'id', 'code', 'revision', 'status', 'createdAt', 'physicalApproved', 'costKnown', 'quoteEligible'];
const view: SchemaObject = { type: 'object', additionalProperties: false, required: viewRequired, properties: {
  ...fields, id: { type: 'string' }, code, revision: positive, status: { type: 'string', enum: ['DRAFT', 'APPROVED', 'RETIRED'] }, createdAt: { type: 'string', format: 'date-time' },
  physicalApproved: { type: 'boolean' }, costKnown: { type: 'boolean' }, quoteEligible: { type: 'boolean', enum: [false], description: 'Always false; no checkout use is activated.' },
} };
const detail: SchemaObject = { ...view, required: [...viewRequired, 'evidenceTracked', 'costEvidenceReference', 'recordedReason', 'recordedActorId'], properties: {
  ...view.properties, evidenceTracked: { type: 'boolean' }, costEvidenceReference: { type: 'string', nullable: true, maxLength: 120 },
  recordedReason: { type: 'string', maxLength: 500 }, recordedActorId: { type: 'string' },
} };
const response: SchemaObject = { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['package'], properties: { package: detail } } } };
export const packageSchemas = {
  code, response,
  commandResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['package'], properties: { package: view } } } } satisfies SchemaObject,
  list: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['items', 'nextAfterCode'], properties: { items: { type: 'array', maxItems: 100, items: view }, nextAfterCode: { ...code, nullable: true } } } } } satisfies SchemaObject,
  draft: { type: 'object', additionalProperties: false, required: [...Object.keys(fields), 'expectedRevision', 'reason', 'costEvidenceReference'], properties: {
    ...fields, expectedRevision: { ...revision, nullable: true }, reason, costEvidenceReference: { type: 'string', nullable: true, maxLength: 120, description: 'Required when cost is known; null only for unknown cost.' },
  } } satisfies SchemaObject,
  transition: { type: 'object', additionalProperties: false, required: ['expectedRevision', 'reason'], properties: { expectedRevision: revision, reason } } satisfies SchemaObject,
  unauthorized: failureError(['AUTH_SESSION_INVALID', 'AUTH_REAUTHENTICATION_REQUIRED'], 401), forbidden: failureError(['FORBIDDEN'], 403),
  invalid: failureError(['INVALID_REQUEST'], 400), conflict: failureError(['STALE_VERSION', 'IDEMPOTENCY_CONFLICT', 'CONFLICT'], 409),
  notFound: failureError(['NOT_FOUND'], 404), unavailable: failureError(['SHIPPING_PACKAGE_UNAVAILABLE'], 500),
};
