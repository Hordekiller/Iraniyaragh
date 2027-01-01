import { describe, expect, it, vi } from 'vitest';
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import { apiFetch } from '@/lib/api/client';
import { readStorefrontFooter, saveStorefrontFooter } from './storefront-footer-api';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'staff-token' }));
describe('private storefront footer API', () => {
  const config = { ...defaultStorefrontFooter(), version: 7, updatedAt: null };
  it('reads with the existing bearer session and abort signal', async () => {
    const signal = new AbortController().signal;
    vi.mocked(apiFetch).mockResolvedValue({ data: { config } });
    expect(await readStorefrontFooter(signal)).toEqual(config);
    expect(apiFetch).toHaveBeenCalledWith('/catalog/storefront-footer/admin', { token: 'staff-token', signal });
  });
  it('writes precisely the versioned draft through authenticated PUT', async () => {
    const body = { ...defaultStorefrontFooter(), expectedVersion: 7 };
    vi.mocked(apiFetch).mockResolvedValue({ data: { config } });
    expect(await saveStorefrontFooter(body)).toEqual(config);
    expect(apiFetch).toHaveBeenCalledWith('/catalog/storefront-footer/admin', { token: 'staff-token', method: 'PUT', body });
  });
});
