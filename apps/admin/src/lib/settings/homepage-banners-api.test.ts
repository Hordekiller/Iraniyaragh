import { expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { readHomepageBanners, saveHomepageBanners } from './homepage-banners-api';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
it('loads the real catalog alongside the editor, preserving versioned saves', async () => {
  const config = { version: 1, banners: [], updatedAt: null };
  const categories = [{ id: 'actual' }];
  const signal = new AbortController().signal;
  vi.mocked(apiFetch).mockResolvedValueOnce({ data: { config } }).mockResolvedValueOnce({ data: { items: [] } })
    .mockResolvedValueOnce({ data: { items: categories } }).mockResolvedValueOnce({ data: { config } });
  expect(await readHomepageBanners(signal)).toEqual({ config, media: [], categories });
  expect(apiFetch).toHaveBeenCalledWith('/catalog/categories', { signal });
  expect(await saveHomepageBanners({ expectedVersion: 1, banners: [] }, 'test-key')).toEqual(config);
});
