import { expect, it, vi } from 'vitest';
import { defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';
import { apiFetch } from '@/lib/api/client';
import { saveStorefrontIdentity } from './storefront-contacts-api';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'staff-token' }));
it('writes the distinct versioned identity command with existing staff authentication', async () => {
  const body = { expectedVersion: 7, identity: null };
  const config = { identity: defaultStorefrontIdentity(), version: 8, updatedAt: null };
  vi.mocked(apiFetch).mockResolvedValue({ data: { config } });
  expect(await saveStorefrontIdentity(body)).toEqual(config);
  expect(apiFetch).toHaveBeenCalledWith('/catalog/storefront-contacts/admin/identity', { token: 'staff-token', method: 'PUT', body });
});
