import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
const string = (maxLength: number): SchemaObject => ({ type: 'string', minLength: 1, maxLength });
const nullable = (schema: SchemaObject): SchemaObject => ({ ...schema, nullable: true });
const int = (minimum: number): SchemaObject => ({ type: 'integer', minimum, maximum: 2147483647 });
const model = (properties: Record<string, SchemaObject>): SchemaObject => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const date: SchemaObject = { type: 'string', format: 'date-time' };
const money: SchemaObject = { type: 'string', pattern: '^(0|[1-9][0-9]{0,18})$', description: 'Exact nonnegative integer IRR; null means unknown, not zero' };
const identity = { fulfillmentId: string(128), shipmentId: nullable(string(128)) };
const physical = { goodsWeightGrams: int(1), packagingWeightGrams: int(0), grossWeightGrams: int(1), outerLengthMm: int(1), outerWidthMm: int(1), outerHeightMm: int(1), measuredAt: date };
const expense = nullable(model({ amountRial: money, reference: string(160), recordedAt: date }));
const summaryProperties = { id: string(128), orderId: string(128), ...identity, ...physical, revision: int(1), packageCount: { type: 'integer', enum: [1] } as SchemaObject,
  carrierCostRial: nullable(money), packagingCostRial: nullable(money), createdAt: date, evidenceStatus: { type: 'string', enum: ['STAFF_RECORDED_NOT_VERIFIED'] } as SchemaObject };
const summary = model(summaryProperties);
const wrap = (properties: Record<string, SchemaObject>) => model({ data: model(properties) });
export const evidenceSchemas = {
  error: model({ code: string(128), message: string(500) }),
  input: model({ expectedRevision: nullable(int(1)), ...identity, ...physical, carrier: nullable(string(80)), weighingReference: string(160), carrierCost: expense, packagingCost: expense, reason: string(500) }),
  command: wrap({ measurement: summary }),
  list: wrap({ items: { type: 'array', items: summary }, nextBeforeRevision: nullable(int(1)) }),
  detail: wrap({ measurement: model({ ...summaryProperties, carrier: nullable(string(80)), weighingReference: string(160),
    carrierCostReference: nullable(string(160)), carrierCostRecordedAt: nullable(date), packagingCostReference: nullable(string(160)),
    packagingCostRecordedAt: nullable(date), reason: string(500), actorId: string(128) }) }),
};
