import type { CategoryListResponse, HomepageBannerMediaOptionsResponse, HomepageBannersAdminResponse, HomepageBannersUpdate } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export async function readHomepageBanners(signal?: AbortSignal) {
  const [config, media, categories] = await Promise.all([
    apiFetch<HomepageBannersAdminResponse['data']>('/catalog/homepage-banners/admin', { token: getAccessToken(), signal }),
    apiFetch<HomepageBannerMediaOptionsResponse['data']>('/catalog/homepage-banners/admin/media-options', { token: getAccessToken(), signal }),
    apiFetch<CategoryListResponse['data']>('/catalog/categories', { signal }),
  ]);
  return { config: config.data.config, media: media.data.items, categories: categories.data.items };
}

export async function saveHomepageBanners(body: HomepageBannersUpdate, key: string, signal?: AbortSignal) {
  return (await apiFetch<HomepageBannersAdminResponse['data']>('/catalog/homepage-banners/admin', {
    token: getAccessToken(), signal, method: 'PUT', body, headers: { 'Idempotency-Key': key },
  })).data.config;
}
