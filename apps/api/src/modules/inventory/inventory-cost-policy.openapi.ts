import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { failureError } from '../orders/order-openapi-schemas';
const object = (properties: Record<string, SchemaObject>): SchemaObject => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const method: SchemaObject = { type: 'string', enum: ['FIFO', 'MOVING_WEIGHTED_AVERAGE'], nullable: true, description: 'Null means undecided. Selection alone never enables valuation.' };
const policy = object({ id: { type: 'string' }, version: { type: 'integer', minimum: 1 }, method, createdAt: { type: 'string', format: 'date-time' } });
const amount: SchemaObject = { type: 'string', pattern: '^(0|[1-9][0-9]{0,18})$' };
const quantity: SchemaObject = { type: 'integer', minimum: 0 };
const sequence: SchemaObject = { type: 'integer', minimum: 1 };
const historyRow = object({
  sequence, version: sequence, method: { type: 'string', enum: ['FIFO', 'MOVING_WEIGHTED_AVERAGE'] },
  quantity, remainingIrr: amount, acquiredIrr: amount, cogsIrr: amount,
  postedAt: { type: 'string', format: 'date-time' }, opening: { type: 'boolean' }, evidencedOpening: { type: 'boolean' }, movementCount: quantity,
});
export const costPolicySchemas = {
  coverage: object({ data: object({
    scope: object({ warehouseId: { type: 'string' }, variantId: { type: 'string', nullable: true } }),
    valuationEnabled: { type: 'boolean', enum: [false] }, currency: { type: 'string', enum: ['IRR'] },
    snapshotAt: { type: 'string', format: 'date-time' },
    postedPageSubtotalIrr: { type: 'string', nullable: true, pattern: '^(0|[1-9][0-9]{0,19})$' },
    previewPageSubtotalIrr: { type: 'string', nullable: true, pattern: '^(0|[1-9][0-9]{0,19})$' },
    evidenceRequiredPageCount: { type: 'integer', minimum: 0, maximum: 5 },
    items: { type: 'array', maxItems: 5, items: object({
      balanceId: { type: 'string' }, locationId: { type: 'string' }, locationCode: { type: 'string' }, variantId: { type: 'string' },
      sku: { type: 'string' }, productName: { type: 'string' }, inventoryUnit: { type: 'string' }, onHand: quantity,
      knownQuantity: quantity, unvaluedQuantity: quantity, status: { type: 'string', enum: ['POSTED_CURRENT','VERIFIED_PREVIEW','EVIDENCE_REQUIRED'] },
      remainingIrr: { ...amount, nullable: true }, method: { ...method, enum: ['FIFO', 'MOVING_WEIGHTED_AVERAGE', null], description: 'Null means no reconciled cost evidence is available for this balance.' }, policyVersion: { ...sequence, nullable: true }, reason: { type: 'string', nullable: true },
    }) },
    nextAfterBalanceId: { type: 'string', nullable: true },
  }) }),
  history: object({ data: object({
    scope: object({ warehouseId: { type: 'string' }, locationId: { type: 'string' }, variantId: { type: 'string' } }),
    balance: { ...object({ onHand: quantity, reserved: quantity, version: quantity }), nullable: true },
    latestSequence: { ...sequence, nullable: true }, items: { type: 'array', items: historyRow, maxItems: 20 },
    nextBeforeSequence: { ...sequence, nullable: true },
  }) }),
  body: object({ method, expectedVersion: { type: 'integer', minimum: 1, maximum: 2147483646, nullable: true }, reason: { type: 'string', minLength: 1, maxLength: 500 } }),
  response: object({ data: object({ policy: { ...policy, nullable: true }, valuationEnabled: { type: 'boolean', enum: [false] },
    activationGate: { type: 'string', enum: ['COST_LEDGER_ACCEPTANCE_REQUIRED'] }, missingCostTreatment: { type: 'string', enum: ['REQUIRE_EVIDENCE'] } }) }),
  unauthorized: failureError(['AUTH_SESSION_INVALID', 'AUTH_REAUTHENTICATION_REQUIRED'], 401),
  forbidden: failureError(['FORBIDDEN'], 403), invalid: failureError(['VALIDATION_ERROR'], 400),
  conflict: failureError(['STALE_VERSION', 'IDEMPOTENCY_CONFLICT', 'CONFLICT'], 409), unavailable: failureError(['INVENTORY_COST_POLICY_UNAVAILABLE'], 500),
};
