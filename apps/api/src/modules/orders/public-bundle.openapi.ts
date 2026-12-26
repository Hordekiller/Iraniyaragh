import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { cartPromotion } from './checkout.openapi';
import { failureError } from './order-openapi-schemas';

const object = (properties: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const string: SchemaObject = { type: 'string' };
const reference = {
  promotionId: { ...string, pattern: '^[A-Za-z0-9_-]{1,64}$' },
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2147483647 } as SchemaObject,
};
const key: SchemaObject = { ...string, pattern: '^[a-f0-9]{64}$' };
const quantity: SchemaObject = { type: 'integer', minimum: 1, maximum: 999999 };
const money = object({ amount: { ...string, pattern: '^[0-9]+$' }, currency: { ...string, enum: ['IRR'] } });
const identity = { variantId: string, sku: string, title: string };
const offerId = { promotionId: string, promotionVersion: reference.expectedVersion };

export const openApiPublicBundle = {
  reference: object(reference),
  commit: object({ ...reference, previewKey: key }),
  offers: object({ data: object({ items: { type: 'array', maxItems: 12, items: object({
    ...offerId, name: string, components: { type: 'array', minItems: 2, maxItems: 12, items: object({ ...identity, quantity }) },
  }) } }) }),
  preview: object({ data: object({
    ...offerId, cartVersion: { type: 'integer', minimum: 0 },
    lines: { type: 'array', minItems: 2, maxItems: 100, items: object({
      ...identity, quantity, addQuantity: { type: 'integer', minimum: 0, maximum: 999999 },
      available: { type: 'integer', minimum: 0 }, unitPrice: money, lineTotal: money,
    }) },
    itemSubtotal: money, promotion: cartPromotion, previousPayable: money, addedBundleDiscount: money, previewKey: key,
  }) }),
  notFound: failureError(['NOT_FOUND', 'SKU_NOT_FOUND'], 404),
  conflict: failureError(['QUOTE_CHANGED', 'CART_LINE_LIMIT_EXCEEDED', 'IDEMPOTENCY_CONFLICT', 'CONFLICT', 'CUSTOMER_ACCOUNT_REQUIRED'], 409),
  stock: failureError(['INSUFFICIENT_STOCK', 'CART_QUANTITY_INVALID'], 422),
};
