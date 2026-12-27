import type {
  AdminOrderDetailResponse,
  AdminOrderListResponse,
  FulfillmentPickListResponse,
  FulfillmentPickResponse,
  StaffOrderCreateResponse,
  StaffOrderOptionsResponse,
} from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import type { AdminOrderQuery, AdminOrdersApi } from './orders-types';

function toQuery(query: AdminOrderQuery): string {
  const params = new URLSearchParams();
  const values: Record<string, string | number | undefined> = {
    page: query.page,
    perPage: query.perPage,
    search: query.search,
    status: query.orderStatus,
    paymentStatus: query.paymentStatus,
    fulfillmentStatus: query.fulfillmentStatus,
    createdFrom: query.createdFrom,
    createdTo: query.createdTo,
    sortBy: query.sortBy,
    sortDir: query.sortDir,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export async function listOrders(query: AdminOrderQuery, signal?: AbortSignal) {
  const response = await apiFetch<AdminOrderListResponse['data']>(`/orders/admin${toQuery(query)}`, {
    token: getAccessToken(),
    signal,
  });
  return response.data;
}

export async function getOrder(id: string, signal?: AbortSignal) {
  const response = await apiFetch<AdminOrderDetailResponse['data']>(
    `/orders/admin/${encodeURIComponent(id)}`,
    { token: getAccessToken(), signal },
  );
  return response.data.order;
}

export async function getPicks(id: string, signal?: AbortSignal) {
  const response = await apiFetch<FulfillmentPickListResponse['data']>(
    `/orders/admin/${encodeURIComponent(id)}/fulfillment/picks`,
    { token: getAccessToken(), signal },
  );
  return response.data;
}

async function fulfillmentCommand(id: string, command: 'start' | 'ready', idempotencyKey: string) {
  await apiFetch(`/orders/admin/${encodeURIComponent(id)}/fulfillment/${command}`, {
    method: 'POST', token: getAccessToken(), headers: { 'Idempotency-Key': idempotencyKey },
  });
}

export async function startFulfillment(id: string, idempotencyKey: string) {
  return fulfillmentCommand(id, 'start', idempotencyKey);
}

export async function markReady(id: string, idempotencyKey: string) {
  return fulfillmentCommand(id, 'ready', idempotencyKey);
}

export async function recordPick(id: string, itemId: string, quantity: number, idempotencyKey: string) {
  await apiFetch<FulfillmentPickResponse['data']>(
    `/orders/admin/${encodeURIComponent(id)}/fulfillment/items/${encodeURIComponent(itemId)}/pick`,
    { method: 'POST', body: { quantity }, token: getAccessToken(), headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

export async function dispatchShipment(id: string, carrier: string, trackingCode: string | null, idempotencyKey: string, handoffProofReference?: string) {
  await apiFetch(`/orders/admin/${encodeURIComponent(id)}/shipment/dispatch`, {
    method: 'POST', body: { carrier, trackingCode, ...(handoffProofReference ? { handoffProofReference } : {}) }, token: getAccessToken(),
    headers: { 'Idempotency-Key': idempotencyKey },
  });
}

export async function registerTracking(id: string, trackingCode: string, idempotencyKey: string) {
  await apiFetch(`/orders/admin/${encodeURIComponent(id)}/shipment/tracking`, {
    method: 'POST', body: { trackingCode }, token: getAccessToken(),
    headers: { 'Idempotency-Key': idempotencyKey },
  });
}

export async function confirmDelivery(id: string, proofReference: string, idempotencyKey: string) {
  await apiFetch(`/orders/admin/${encodeURIComponent(id)}/shipment/deliver`, {
    method: 'POST', body: { proofReference }, token: getAccessToken(),
    headers: { 'Idempotency-Key': idempotencyKey },
  });
}

/**
 * Create a staff-entered order. The client sends only variant ids, quantities
 * and the shipping address; every amount is priced by the API.
 */
export async function createStaffOrder(
  input: {
    customerId: string;
    lines: { variantId: string; quantity: number }[];
    address: {
      provinceCode: string;
      city: string;
      address: string;
      postalCode: string;
      recipient: string;
      mobile: string;
    };
    note?: string;
  },
  idempotencyKey: string,
) {
  const response = await apiFetch<StaffOrderCreateResponse['data']>('/orders/admin', {
    method: 'POST',
    body: input,
    token: getAccessToken(),
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  return response.data;
}

/**
 * Typeahead source for the staff order form. It is a separate endpoint on
 * purpose: order-taking staff can search the customers and SKUs they need
 * without also holding the customer-record or purchasing permission.
 */
export async function searchStaffOrderOptions(
  query: { kind: 'customer' | 'variant'; search?: string; signal?: AbortSignal },
) {
  const params = new URLSearchParams({ kind: query.kind, limit: '20' });
  if (query.search && query.search.trim() !== '') {
    params.set('search', query.search.trim());
  }
  const response = await apiFetch<StaffOrderOptionsResponse['data']>(
    `/orders/admin/options?${params.toString()}`,
    { token: getAccessToken(), signal: query.signal },
  );
  return response.data;
}

export const ordersApi: AdminOrdersApi = { listOrders, getOrder, getPicks, startFulfillment, markReady, recordPick, dispatchShipment, registerTracking, confirmDelivery };
