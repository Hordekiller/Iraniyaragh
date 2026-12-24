import type { HomepageHighlightsAdminResponse, HomepageHighlightsUpdate } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
export async function readHomepageHighlights(signal?:AbortSignal) {
  return (await apiFetch<HomepageHighlightsAdminResponse['data']>('/catalog/homepage-highlights/admin',{token:getAccessToken(),signal})).data.config;
}
export async function saveHomepageHighlights(body:HomepageHighlightsUpdate,key:string,signal?:AbortSignal) {
  return (await apiFetch<HomepageHighlightsAdminResponse['data']>('/catalog/homepage-highlights/admin',{token:getAccessToken(),signal,method:'PUT',body,headers:{'Idempotency-Key':key}})).data.config;
}
