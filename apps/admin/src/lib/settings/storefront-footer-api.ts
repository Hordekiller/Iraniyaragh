import type { StorefrontFooterAdminResponse, StorefrontFooterUpdate } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
export async function readStorefrontFooter(signal?: AbortSignal) {
  return (await apiFetch<StorefrontFooterAdminResponse['data']>('/catalog/storefront-footer/admin', { token: getAccessToken(), signal })).data.config;
}
export async function saveStorefrontFooter(body: StorefrontFooterUpdate) {
  return (await apiFetch<StorefrontFooterAdminResponse['data']>('/catalog/storefront-footer/admin', { token: getAccessToken(), method: 'PUT', body })).data.config;
}
