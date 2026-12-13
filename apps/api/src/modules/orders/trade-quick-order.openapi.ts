import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

const object = (properties: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object', properties, required: Object.keys(properties),
});
const string: SchemaObject = { type: 'string' };
const quantity: SchemaObject = { type: 'integer', minimum: 1, maximum: 999999 };
const lines: SchemaObject = { type: 'array', minItems: 1, maxItems: 100, items: object({ sku: { ...string, maxLength: 120 }, quantity }) };
const money = { ...object({ amount: { ...string, pattern: '^[0-9]+$' }, currency: { ...string, enum: ['IRR'] } }), nullable: true };
const key: SchemaObject = { ...string, pattern: '^[a-f0-9]{64}$' };

export const openApiTradeQuickOrder = {
  request: object({ lines }),
  commit: object({ lines, previewKey: key }),
  response: object({ data: object({
    lines: { type: 'array', items: object({
      sku: string, quantity,
      status: { ...string, enum: ['READY', 'SKU_UNAVAILABLE', 'INSUFFICIENT_STOCK', 'CART_QUANTITY_LIMIT'] },
      available: { type: 'integer', minimum: 0, nullable: true },
      unitPrice: money, projectedLineTotal: money,
    }) },
    previewKey: { ...key, nullable: true },
    itemSubtotal: money, cartPayable: money,
  }) }),
};
