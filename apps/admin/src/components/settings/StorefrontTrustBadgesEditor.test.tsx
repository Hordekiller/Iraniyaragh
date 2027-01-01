import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { StorefrontTrustBadgesEditor } from './StorefrontTrustBadgesEditor';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'test' }));
vi.mock('./StorefrontAssetPicker', () => ({
  StorefrontAssetPicker: ({ onChange }: { onChange: (id: string) => void }) => <button onClick={() => onChange('ready-media')}>Choose ready asset</button>,
}));
const badge = { id: 'fixture', issuerType: 'EXTERNAL_ISSUER', issuerDomain: 'issuer.example.org', verificationUrl: 'https://issuer.example.org/verify',
  label: 'Synthetic fixture', mediaId: 'ready-media', enabled: true, expiresAt: null };
beforeEach(() => { vi.mocked(apiFetch).mockReset(); });
it('starts collapsed, allows an empty config and requires separate attestations for published badges', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ data: { config: { version: 1, approvedDomains: [badge.issuerDomain], badges: [badge], updatedAt: null } } });
  render(<StorefrontTrustBadgesEditor />);
  expect(apiFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'مدیریت نشان‌ها' }));
  const save = await screen.findByRole('button', { name: 'ذخیره و انتشار نشان‌ها' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /مالک فروشگاه/ }));
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /تأیید می‌کنم/ }));
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(apiFetch).toHaveBeenLastCalledWith('/catalog/storefront-trust-badges/admin', expect.objectContaining({ method: 'PUT',
    body: { expectedVersion: 1, approvedDomains: [badge.issuerDomain], badges: [badge], domainsAttested: true, publicationAttested: true } })));
});
it('new badge begins disabled with no invented values', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ data: { config: { version: 0, approvedDomains: [], badges: [], updatedAt: null } } });
  render(<StorefrontTrustBadgesEditor />);
  fireEvent.click(screen.getByRole('button', { name: 'مدیریت نشان‌ها' }));
  fireEvent.click(await screen.findByRole('button', { name: 'افزودن نشان' }));
  expect(screen.getByRole('checkbox', { name: 'انتشار نشان' })).not.toBeChecked();
  expect(screen.getByRole('textbox', { name: 'نام نشان (متن جایگزین تصویر)' })).toHaveValue('');
  expect(screen.getByRole('button', { name: 'ذخیره و انتشار نشان‌ها' })).toBeDisabled();
});
