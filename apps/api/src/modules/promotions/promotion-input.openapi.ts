import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

const destinationIds: SchemaObject = { type: 'array', maxItems: 200, uniqueItems: true, items: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$' } };
const money: SchemaObject = { type: 'string', nullable: true, pattern: '^(0|[1-9][0-9]{0,17})$' };
const date: SchemaObject = { type: 'string', format: 'date-time', nullable: true };
const positiveLimit: SchemaObject = { type: 'integer', minimum: 1, nullable: true };

export const promotionInputSchema: SchemaObject = {
  type: 'object',
  required: ['name', 'kind', 'mode', 'stackable', 'firstPurchaseOnly', 'customerId', 'targets'],
  properties: {
    name: { type: 'string', maxLength: 160 },
    description: { type: 'string', maxLength: 500, nullable: true },
    badgeText: { type: 'string', maxLength: 40, nullable: true },
    kind: { type: 'string', enum: ['PERCENTAGE', 'FIXED_CART', 'FIXED_ITEM', 'FREE_SHIPPING', 'TIERED_UNIT_PRICE', 'FIXED_BUNDLE_PRICE'] },
    mode: { type: 'string', enum: ['COUPON', 'AUTOMATIC'] },
    percentBp: { type: 'integer', minimum: 1, maximum: 10000, nullable: true },
    amount: money, minOrder: money, maxOrder: money, maxDiscount: money,
    startsAt: date, endsAt: date, maxRedemptions: positiveLimit, perCustomerLimit: positiveLimit,
    shippingGeography: { type: 'object', nullable: true,
      required: ['version', 'includeProvinceIds', 'includeCityIds', 'excludeProvinceIds', 'excludeCityIds'],
      properties: { version: { type: 'integer', minimum: 1 }, includeProvinceIds: destinationIds, includeCityIds: destinationIds,
        excludeProvinceIds: destinationIds, excludeCityIds: destinationIds },
    },
    shippingMinimumQuantity: { type: 'integer', minimum: 1, maximum: 99999900, nullable: true, description: 'Minimum combined quantity of matching cart lines.' },
    shippingMethodCode: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$', nullable: true },
    firstPurchaseOnly: { type: 'boolean' }, stackable: { type: 'boolean' },
    customerId: { type: 'string', maxLength: 64, nullable: true },
    priority: { type: 'integer', minimum: 0, maximum: 10000 },
    tradeOnly: { type: 'boolean', description: 'Only customer accounts with current approved trade status qualify.' },
    quantityTiers: { type: 'array', maxItems: 12, items: {
      type: 'object', required: ['minimumQuantity', 'unitPrice'],
      properties: { minimumQuantity: { type: 'integer', minimum: 2, maximum: 999999 }, unitPrice: { ...money, nullable: false } },
    } },
    bundleComponents: { type: 'array', maxItems: 12, items: {
      type: 'object', required: ['variantId', 'quantity'],
      properties: { variantId: { type: 'string', maxLength: 64 }, quantity: { type: 'integer', minimum: 1, maximum: 999999 } },
    } },
    targets: { type: 'array', maxItems: 200, items: {
      type: 'object', required: ['type', 'targetId', 'exclude'],
      properties: {
        type: { type: 'string', enum: ['PRODUCT', 'VARIANT', 'CATEGORY', 'BRAND'] },
        targetId: { type: 'string', minLength: 1, maxLength: 64 }, exclude: { type: 'boolean' },
      },
    } },
  },
};
