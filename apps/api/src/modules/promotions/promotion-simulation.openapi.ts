import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { promotionInputSchema } from './promotion-input.openapi';

const string = { type: 'string' } satisfies SchemaObject;
const boolean = { type: 'boolean' } satisfies SchemaObject;
const integer = { type: 'integer', minimum: 0 } satisfies SchemaObject;
const money: SchemaObject = { type: 'object', required: ['amount', 'currency'],
  properties: { amount: { ...string, pattern: '^[0-9]+$' }, currency: { ...string, enum: ['IRR'] } } };
const object = (properties: Record<string, SchemaObject>, required = Object.keys(properties)): SchemaObject => ({
  type: 'object', properties, required,
});
const array = (items: SchemaObject): SchemaObject => ({ type: 'array', items });

export const promotionSimulationInputSchema = object({
  lines: { ...array(object({ sku: { ...string, maxLength: 120 }, quantity: { ...integer, minimum: 1, maximum: 999999 } })), minItems: 1, maxItems: 100 },
  customer: { oneOf: [object({ id: string }), object({ trade: boolean, firstPurchase: boolean })] },
  shippingMethodCode: string,
  destination: object({ version: { ...integer, minimum: 1 }, provinceId: string, cityId: string }),
  couponCode: { ...string, maxLength: 80 },
  draft: object({ id: string, promotion: promotionInputSchema }, ['promotion']),
}, ['lines', 'customer']);

export const promotionSimulationResponseSchema = object({ data: object({
  lines: array(object({ sku: string, quantity: integer, available: integer, unitPrice: money, subtotal: money, discount: money, payable: money, netUnitPrice: { ...money, nullable: true } })),
  subtotal: money, itemDiscount: money, shipping: money, shippingDiscount: money, tradeItemDiscount: money, payable: money,
  applied: array(object({ promotionId: string, name: string, kind: string, discount: money, shippingDiscount: money,
    allocations: array(object({ variantId: string, discount: money })), tradeOnly: boolean },
    ['promotionId', 'name', 'kind', 'discount', 'shippingDiscount', 'allocations'])),
  rejected: array(object({ promotionId: string, name: string, reason: string })),
  couponError: { ...object({ code: string, message: string }), nullable: true },
}) });
