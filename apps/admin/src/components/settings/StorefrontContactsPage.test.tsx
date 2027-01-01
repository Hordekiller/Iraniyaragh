import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontContactsPage } from './StorefrontContactsPage';
import { readStorefrontContacts, saveStorefrontContacts, saveStorefrontIdentity } from '@/lib/settings/storefront-contacts-api';

import { ApiClientError } from '@/lib/api/client';
import { defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';

const auth = vi.hoisted(() => ({ user: { userId: 'staff', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/storefront-contacts-api', () => ({ readStorefrontContacts: vi.fn(), saveStorefrontContacts: vi.fn(), saveStorefrontIdentity: vi.fn() }));

describe('storefront contact settings', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    vi.mocked(readStorefrontContacts).mockReset().mockResolvedValue({ links: [], version: 0, updatedAt: null });
    vi.mocked(saveStorefrontIdentity).mockReset();
    vi.mocked(saveStorefrontContacts).mockReset().mockResolvedValue({ links: [], version: 1, updatedAt: new Date().toISOString() });
  });
  it('adds a channel, edits its link, and saves the list', async () => {
    render(<StorefrontContactsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'افزودن راه ارتباطی' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'نشانی کامل https' }), { target: { value: 'https://instagram.com/shop' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText('راه‌های ارتباطی ذخیره و منتشر شدند.');
    expect(saveStorefrontContacts).toHaveBeenCalledWith({ expectedVersion: 0, links: [expect.objectContaining({ channel: 'instagram', label: 'اینستاگرام', value: 'https://instagram.com/shop' })] });
  });
  it('removes a configured channel and publishes the shorter list', async () => {
    vi.mocked(readStorefrontContacts).mockResolvedValueOnce({ links: [{ id: 'ig', channel: 'instagram', label: 'اینستاگرام', value: 'https://instagram.com/shop' }], version: 2, updatedAt: null });
    render(<StorefrontContactsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'حذف' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText('راه‌های ارتباطی ذخیره و منتشر شدند.');
    expect(saveStorefrontContacts).toHaveBeenCalledWith({ expectedVersion: 2, links: [] });
  });
  it('requires an attested draft before publishing a changed seal', async () => {
    render(<StorefrontContactsPage />);
    const id = await screen.findByRole('textbox', { name: 'شناسه نماد' });
    fireEvent.change(id, { target: { value: '42' } });
    const publish = screen.getByRole('button', { name: 'ذخیره و انتشار' });
    expect(publish).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /تأیید می‌کنم/ }));
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    await screen.findByText('راه‌های ارتباطی ذخیره و منتشر شدند.');
    expect(saveStorefrontContacts).toHaveBeenCalledWith({ expectedVersion: 0, links: [], trustSeal: { id: '42', code: expect.any(String) }, trustSealVerified: true });
  });
  it('allows explicit withdrawal without altering links', async () => {
    render(<StorefrontContactsPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'نمایش نماد در پایین فروشگاه' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText('راه‌های ارتباطی ذخیره و منتشر شدند.');
    expect(saveStorefrontContacts).toHaveBeenCalledWith({ expectedVersion: 0, links: [], trustSeal: null });
  });
  it('does not request settings without the permission', () => {
    auth.user.permissions = [];
    render(<StorefrontContactsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
    expect(readStorefrontContacts).not.toHaveBeenCalled();
  });

it('publishes plain identity separately, keeps contact version synchronized, and explicitly resets', async () => {
  const initial = defaultStorefrontIdentity();
  const identity = { ...initial, footerTagline: 'عبارت آزمایشی' };
  vi.mocked(saveStorefrontIdentity).mockResolvedValueOnce({ identity, version: 1, updatedAt: null }).mockResolvedValueOnce({ identity: initial, version: 2, updatedAt: null });
  render(<StorefrontContactsPage />);
  const field = await screen.findByRole('textbox', { name: 'عبارت کوتاه فروشگاه' });
  const publish = screen.getByRole('button', { name: 'انتشار متن معرفی' });
  expect(field).toHaveValue(initial.footerTagline);
  expect(publish).toBeDisabled();
  fireEvent.change(field, { target: { value: '<b>ناامن</b>' } });
  expect(publish).toBeDisabled();
  fireEvent.change(field, { target: { value: identity.footerTagline } });
  fireEvent.click(publish);
  await screen.findByText(/متن معرفی منتشر شد/);
  expect(saveStorefrontIdentity).toHaveBeenNthCalledWith(1, { expectedVersion: 0, identity });
  expect(saveStorefrontContacts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'بازگرداندن متن اولیه' }));
  fireEvent.click(publish);
  await screen.findByText(/متن معرفی منتشر شد/);
  expect(saveStorefrontIdentity).toHaveBeenNthCalledWith(2, { expectedVersion: 1, identity: null });
  expect(field).toHaveValue(initial.footerTagline);
});
it('does not publish identity while editing a contact; can cancel edits to copy', async () => {
  render(<StorefrontContactsPage />);
  const field = await screen.findByRole('textbox', { name: 'عبارت کوتاه فروشگاه' });
  fireEvent.change(field, { target: { value: 'عبارت آزمایشی' } });
  fireEvent.click(screen.getByRole('button', { name: 'لغو تغییر متن' }));
  expect(field).toHaveValue(defaultStorefrontIdentity().footerTagline);
  fireEvent.click(screen.getByRole('button', { name: 'افزودن راه ارتباطی' }));
  expect(field).toBeDisabled();
  expect(screen.getByRole('button', { name: 'انتشار متن معرفی' })).toBeDisabled();
  expect(saveStorefrontIdentity).not.toHaveBeenCalled();
});

it('never reports unknown publication success and requires an explicit refresh before retry', async () => {
  vi.mocked(saveStorefrontIdentity).mockRejectedValueOnce(new Error('offline'));
  render(<StorefrontContactsPage />);
  const field = await screen.findByRole('textbox', { name: 'عبارت کوتاه فروشگاه' });
  fireEvent.change(screen.getByRole('textbox', { name: 'توضیح معرفی فروشگاه' }), { target: { value: 'توضیح آزمایشی' } });
  const publish = screen.getByRole('button', { name: 'انتشار متن معرفی' });
  fireEvent.click(publish);
  await screen.findByText(/نتیجهٔ ذخیره مشخص نیست/);
  expect(publish).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'بازخوانی متن منتشرشده' }));
  await screen.findByDisplayValue(defaultStorefrontIdentity().organizationDescription);
  expect(field).toHaveValue(defaultStorefrontIdentity().footerTagline);
  expect(saveStorefrontIdentity).toHaveBeenCalledOnce();
});
it.each(['STALE_VERSION', 'AUTH_REAUTHENTICATION_REQUIRED'])('handles identity command failure %s without false success', async code => {
  vi.mocked(saveStorefrontIdentity).mockRejectedValueOnce(new ApiClientError({ code, statusCode: code === 'STALE_VERSION' ? 409 : 401, requestId: 'fixture', message: 'test' }));
  render(<StorefrontContactsPage />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'عبارت کوتاه فروشگاه' }), { target: { value: 'عبارت آزمایشی' } });
  fireEvent.click(screen.getByRole('button', { name: 'انتشار متن معرفی' }));
  await screen.findByText(code === 'STALE_VERSION' ? /تنظیمات هم‌زمان تغییر/ : /احراز هویت دومرحله‌ای تازه/);
  expect(screen.queryByText(/متن معرفی منتشر شد/)).not.toBeInTheDocument();
});

it('rejects an unexpected publication receipt even when transport succeeds', async () => {
  vi.mocked(saveStorefrontIdentity).mockResolvedValueOnce({ identity: defaultStorefrontIdentity(), version: 2, updatedAt: null });
  render(<StorefrontContactsPage />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'عبارت کوتاه فروشگاه' }), { target: { value: 'عبارت آزمایشی' } });
  const publish = screen.getByRole('button', { name: 'انتشار متن معرفی' });
  fireEvent.click(publish);
  await screen.findByText(/نتیجهٔ ذخیره مشخص نیست/);
  expect(publish).toBeDisabled();
  expect(screen.queryByText(/متن معرفی منتشر شد/)).not.toBeInTheDocument();
});

});
