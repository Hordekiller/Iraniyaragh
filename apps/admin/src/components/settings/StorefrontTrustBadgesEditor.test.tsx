import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { StorefrontTrustBadgesEditor } from './StorefrontTrustBadgesEditor';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'test' }));
vi.mock('./StorefrontAssetPicker', () => ({
  StorefrontAssetPicker: ({ onChange, onWorkChange, disabled }: { onChange: (id: string | null) => void; onWorkChange: (busy: boolean) => void; disabled: boolean }) => <>
    <button disabled={disabled} onClick={() => onChange('ready-media')}>Choose ready asset</button>
    <button disabled={disabled} onClick={() => onChange(null)}>Remove asset</button>
    <button disabled={disabled} onClick={() => onWorkChange(true)}>Begin asset processing</button>
    <button disabled={disabled} onClick={() => onWorkChange(false)}>Finish asset processing</button>
  </>,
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


const empty = { version: 0, approvedDomains: [], badges: [], updatedAt: null };
const envelope = (config: object) => ({ data: { config } });
const open = () => fireEvent.click(screen.getByRole('button', { name: 'مدیریت نشان‌ها' }));
const saveButton = () => screen.getByRole('button', { name: 'ذخیره و انتشار نشان‌ها' });
const domainsApproval = () => screen.getByRole('checkbox', { name: /مالک فروشگاه/ });
const publishApproval = () => screen.getByRole('checkbox', { name: /تأیید می‌کنم/ });

it('edits an actual draft, validates each field, blocks processing, and publishes only explicit approvals', async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce(envelope(empty)).mockImplementationOnce(async (_path, options) => {
    const body = options?.body as { badges: object[]; approvedDomains: string[] };
    return envelope({ version: 1, approvedDomains: body.approvedDomains, badges: body.badges, updatedAt: null });
  });
  render(<StorefrontTrustBadgesEditor />);
  open();
  const domains = await screen.findByRole('textbox', { name: /دامنه‌های رسمی تأییدشده/ });
  fireEvent.change(domains, { target: { value: 'issuer.example.org' } });
  expect(saveButton()).toBeDisabled();
  fireEvent.click(domainsApproval());
  fireEvent.click(screen.getByRole('button', { name: 'افزودن نشان' }));
  const group = within(screen.getByRole('group', { name: 'نشان 1' }));
  expect(saveButton()).toBeDisabled();
  fireEvent.change(group.getByRole('textbox', { name: 'نام نشان (متن جایگزین تصویر)' }), { target: { value: 'Verified fixture mark' } });
  expect(saveButton()).toBeDisabled();
  fireEvent.change(group.getByRole('textbox', { name: 'دامنه رسمی صادرکننده' }), { target: { value: 'issuer.example.org' } });
  expect(saveButton()).toBeDisabled();
  fireEvent.change(group.getByRole('textbox', { name: 'نشانی HTTPS استعلام رسمی' }), { target: { value: 'https://issuer.example.org/verify' } });
  expect(saveButton()).toBeDisabled();
  fireEvent.click(group.getByRole('button', { name: 'Choose ready asset' }));
  expect(saveButton()).toBeEnabled();
  fireEvent.click(group.getByRole('button', { name: 'Remove asset' }));
  expect(saveButton()).toBeDisabled();
  fireEvent.click(group.getByRole('button', { name: 'Choose ready asset' }));
  const expiry = group.getByLabelText('پایان اعتبار (اختیاری، نیمه‌شب UTC)');
  fireEvent.change(expiry, { target: { value: '2099-01-01' } });
  expect(expiry).toHaveValue('2099-01-01');
  fireEvent.change(expiry, { target: { value: '' } });
  expect(expiry).toHaveValue('');
  fireEvent.change(expiry, { target: { value: '2099-01-02' } });
  fireEvent.click(group.getByRole('button', { name: 'Begin asset processing' }));
  expect(saveButton()).toBeDisabled();
  expect(group.getByRole('button', { name: 'حذف نشان' })).toBeDisabled();
  fireEvent.click(group.getByRole('button', { name: 'Finish asset processing' }));
  fireEvent.click(group.getByRole('checkbox', { name: 'انتشار نشان' }));
  expect(saveButton()).toBeDisabled();
  fireEvent.click(publishApproval());
  expect(saveButton()).toBeEnabled();
  // Changing official domains clears both attestations, even after approval.
  fireEvent.change(domains, { target: { value: 'issuer.example.org\nsecond.example.org' } });
  expect(domainsApproval()).not.toBeChecked();
  expect(publishApproval()).not.toBeChecked();
  expect(saveButton()).toBeDisabled();
  fireEvent.click(domainsApproval());
  fireEvent.click(publishApproval());
  fireEvent.click(saveButton());
  await screen.findByText('تنظیمات نشان‌ها منتشر شد.');
  expect(apiFetch).toHaveBeenLastCalledWith('/catalog/storefront-trust-badges/admin', expect.objectContaining({
    method: 'PUT', body: {
      expectedVersion: 0, approvedDomains: ['issuer.example.org', 'second.example.org'],
      badges: [expect.objectContaining({ label: 'Verified fixture mark', issuerDomain: 'issuer.example.org', verificationUrl: 'https://issuer.example.org/verify',
        mediaId: 'ready-media', enabled: true, expiresAt: '2099-01-02T00:00:00.000Z' })],
      domainsAttested: true, publicationAttested: true,
    },
  }));
  expect(domainsApproval()).not.toBeChecked();
  expect(publishApproval()).not.toBeChecked();
});

it('withdraws the active badge, retries a failed save, and reloads the published revision', async () => {
  const initial = { version: 3, approvedDomains: [badge.issuerDomain], badges: [badge, { ...badge, id: 'second', enabled: false }], updatedAt: null };
  vi.mocked(apiFetch).mockResolvedValueOnce(envelope(initial)).mockRejectedValueOnce(new Error('fixture failure'))
    .mockResolvedValueOnce(envelope(initial)).mockResolvedValueOnce(envelope({ ...empty, version: 4 }));
  render(<StorefrontTrustBadgesEditor />);
  open();
  await screen.findByRole('group', { name: 'نشان 1' });
  fireEvent.click(domainsApproval());
  fireEvent.click(publishApproval());
  const first = within(screen.getByRole('group', { name: 'نشان 1' }));
  fireEvent.click(first.getByRole('checkbox', { name: 'انتشار نشان' }));
  expect(screen.queryByRole('checkbox', { name: /تأیید می‌کنم/ })).toBeNull();
  expect(saveButton()).toBeEnabled();
  fireEvent.click(saveButton());
  await screen.findByText(/ذخیره انجام نشد/);
  expect(saveButton()).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'بازخوانی' }));
  await waitFor(() => expect(first.getByRole('checkbox', { name: 'انتشار نشان' })).toBeChecked());
  fireEvent.click(within(screen.getByRole('group', { name: 'نشان 2' })).getByRole('button', { name: 'حذف نشان' }));
  fireEvent.click(within(screen.getByRole('group', { name: 'نشان 1' })).getByRole('button', { name: 'حذف نشان' }));
  fireEvent.change(screen.getByRole('textbox', { name: /دامنه‌های رسمی تأییدشده/ }), { target: { value: '' } });
  fireEvent.click(saveButton());
  await screen.findByText('تنظیمات نشان‌ها منتشر شد.');
  expect(apiFetch).toHaveBeenLastCalledWith('/catalog/storefront-trust-badges/admin', expect.objectContaining({
    method: 'PUT', body: { expectedVersion: 3, approvedDomains: [], badges: [] },
  }));
});

it('reports read failures, retries from the uninitialized state and ignores aborted reads when closed', async () => {
  let resolveRead!: (value: ReturnType<typeof envelope>) => void;
  let rejectRead!: (reason: Error) => void;
  vi.mocked(apiFetch).mockRejectedValueOnce(new Error('fixture read failure'))
    .mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject; }))
    .mockResolvedValueOnce(envelope(empty));
  render(<StorefrontTrustBadgesEditor />);
  open();
  await screen.findByText('دریافت نشان‌ها انجام نشد.');
  fireEvent.click(screen.getByRole('button', { name: 'بازخوانی نشان‌ها' }));
  fireEvent.click(screen.getByRole('button', { name: 'بستن مدیریت نشان‌ها' }));
  await act(async () => { resolveRead(envelope({ ...empty, version: 9 })); });
  open();
  fireEvent.click(screen.getByRole('button', { name: 'بستن مدیریت نشان‌ها' }));
  await act(async () => { rejectRead(new Error('aborted fixture read')); });
  open();
  await screen.findByText('هنوز نشانی ثبت نشده است.');
  expect(screen.queryByText('دریافت نشان‌ها انجام نشد.')).toBeNull();
});
