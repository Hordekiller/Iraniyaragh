import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { failureEnvelope } from './order-openapi-schemas';

export const shipmentSnapshot: SchemaObject = {
  type: 'object', additionalProperties: false,
  required: ['id', 'carrier', 'trackingCode', 'status', 'dispatchedAt'],
  properties: {
    id: { type: 'string' }, carrier: { type: 'string' }, trackingCode: { type: 'string' },
    status: { type: 'string', enum: ['SHIPPED', 'DELIVERED', 'RETURNED'] },
    dispatchedAt: { type: 'string', format: 'date-time' },
  },
};

export const staffShipmentSnapshot: SchemaObject = {
  ...shipmentSnapshot,
  properties: { ...shipmentSnapshot.properties, trackingCode: { type: 'string', nullable: true } },
};
export const pendingTrackingShipment: SchemaObject = {
  ...shipmentSnapshot,
  required: ['id', 'carrier', 'status', 'dispatchedAt'],
  properties: { id: { type: 'string' }, carrier: { type: 'string' },
    status: { type: 'string', enum: ['SHIPPED', 'DELIVERED', 'RETURNED'] },
    dispatchedAt: { type: 'string', format: 'date-time' } },
};
const trackingCode: SchemaObject = { type: 'string', minLength: 4, maxLength: 120, pattern: '^[A-Za-z0-9][A-Za-z0-9-]*$' };
export const openApiShipmentDispatch = {
  body: { type: 'object', additionalProperties: false, required: ['carrier'], properties: {
    carrier: { type: 'string', minLength: 2, maxLength: 80, pattern: '^[A-Za-z0-9][A-Za-z0-9 _.-]*$' },
    trackingCode: { ...trackingCode, nullable: true },
    handoffProofReference: { type: 'string', minLength: 4, maxLength: 100, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
  } } satisfies SchemaObject,
  result: { type: 'object', required: ['data'], properties: {
    data: { type: 'object', required: ['shipment'], properties: { shipment: staffShipmentSnapshot } },
  } } satisfies SchemaObject,
  error: failureEnvelope,
};

export const openApiShipmentTracking = {
  ...openApiShipmentDispatch,
  body: { type: 'object', additionalProperties: false, required: ['trackingCode'], properties: { trackingCode } } satisfies SchemaObject,
};
