import type { DeliveryGeography, DeliveryGeographyAdmin, DeliveryGeographyUpdate } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

const route = '/checkout/destinations';

export async function readDeliveryGeography(signal?: AbortSignal) {
  return (await apiFetch<DeliveryGeography>(route, { signal })).data;
}

export async function readAdminDeliveryGeography(signal?: AbortSignal) {
  return (await apiFetch<DeliveryGeographyAdmin>(`${route}/admin`, { token: getAccessToken(), signal })).data;
}

export async function publishDeliveryGeography(body: DeliveryGeographyUpdate, key: string) {
  return (await apiFetch<DeliveryGeographyAdmin>(`${route}/admin`, {
    method: 'PUT', body, token: getAccessToken(), headers: { 'Idempotency-Key': key },
  })).data;
}
