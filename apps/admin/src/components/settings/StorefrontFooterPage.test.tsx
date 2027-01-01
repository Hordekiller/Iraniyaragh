import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import FooterSettingsRoute from '@/app/(dashboard)/settings/footer/page';
import { ApiAbortError, ApiClientError } from '@/lib/api/client';
import { readStorefrontFooter, saveStorefrontFooter } from '@/lib/settings/storefront-footer-api';
const auth = vi.hoisted(() => ({ user: { userId: 'staff', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/storefront-footer-api', () => ({ readStorefrontFooter: vi.fn(), saveStorefrontFooter: vi.fn() }));
describe('footer settings editor', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    auth.isRestoring = false;
    vi.mocked(readStorefrontFooter).mockResolvedValue({ ...defaultStorefrontFooter(), version: 2, updatedAt: null });
    vi.mocked(saveStorefrontFooter).mockImplementation(async ({ expectedVersion, ...config }) => ({ ...config, version: expectedVersion + 1, updatedAt: null }));
  });
  it('reorders, renames, hides and saves through the versioned API', async () => {
    render(<FooterSettingsRoute />);
    fireEvent.click(await screen.findByRole('button', { name: 'بالا بردن تماس و پشتیبانی' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان تماس و پشتیبانی' }), { target: { value: 'ارتباط با ما' } });
    const firstCard = screen.getByRole('textbox', { name: 'عنوان دربارهٔ ایرانی یراق' }).closest('.MuiPaper-root') as HTMLElement;
    fireEvent.click(within(firstCard).getByRole('checkbox', { name: 'نمایش' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText(/پابرگ ذخیره شد/);
    expect(saveStorefrontFooter).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 2, quickLinks: expect.arrayContaining([{ route: 'contact', group: 'support', label: 'ارتباط با ما', enabled: true }, { route: 'about', group: 'storeInfo', label: 'دربارهٔ ایرانی یراق', enabled: false }]) }));
    const savedLinks = vi.mocked(saveStorefrontFooter).mock.calls[0]![0].quickLinks;
    expect(savedLinks.findIndex(item => item.route === 'contact')).toBeLessThan(savedLinks.findIndex(item => item.route === 'returns'));
  });
  it('allows each published provider to be enabled, labeled and reordered independently', async () => {
    render(<FooterSettingsRoute />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'نشانی HTTPS کافه بازار' }), { target: { value: 'https://cafebazaar.ir/app/com.iraniyaragh.app' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'نمایش کافه بازار' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان کافه بازار' }), { target: { value: 'نصب از بازار' } });
    fireEvent.click(screen.getByRole('button', { name: 'بالا بردن کافه بازار' }));
    fireEvent.click(screen.getByRole('button', { name: 'بالا بردن کافه بازار' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText(/پابرگ ذخیره شد/);
    const providers = vi.mocked(saveStorefrontFooter).mock.calls[0]![0].androidApps;
    expect(providers[0]).toEqual({ provider: 'cafeBazaar', enabled: true, label: 'نصب از بازار', url: 'https://cafebazaar.ir/app/com.iraniyaragh.app' });
    expect(providers.slice(1).every(item => !item.enabled && item.url === '')).toBe(true);
  });
  it('renames and reorders groups and changes a link group', async () => {
    render(<FooterSettingsRoute />);
    await screen.findByText('دسترسی سریع');
    const group = screen.getAllByRole('textbox', { name: 'عنوان گروه' })[0]!;
    fireEvent.change(group, { target: { value: 'فروشگاه و خرید' } });
    fireEvent.click(screen.getByRole('button', { name: 'پایین بردن گروه فروشگاه و خرید' }));
    const card = screen.getByRole('textbox', { name: 'عنوان دسته‌بندی کالاها' }).closest('.MuiPaper-root') as HTMLElement;
    fireEvent.mouseDown(within(card).getByRole('combobox', { name: 'گروه' }));
    fireEvent.click(await screen.findByRole('option', { name: 'پیگیری سفارش و راهنما' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText(/پابرگ ذخیره شد/);
    expect(saveStorefrontFooter).toHaveBeenCalledWith(expect.objectContaining({ groups: expect.arrayContaining([{ id: 'shopping', label: 'فروشگاه و خرید' }]), quickLinks: expect.arrayContaining([expect.objectContaining({ route: 'categories', group: 'support' })]) }));
    expect(vi.mocked(saveStorefrontFooter).mock.calls[0]![0].groups[1]?.id).toBe('shopping');
  });
  it('validates directions before saving, then resets explicitly', async () => {
    render(<FooterSettingsRoute />);
    const directionCard = (await screen.findByLabelText('عنوان مسیریابی')).closest('.MuiPaper-root') as HTMLElement;
    fireEvent.click(within(directionCard).getByRole('checkbox', { name: 'نمایش' }));
    expect(screen.getByRole('button', { name: 'ذخیره و انتشار' })).toBeDisabled();
    expect(screen.getByText(/برای فعال‌سازی نشانی معتبر لازم است/)).toBeInTheDocument();
    fireEvent.change(within(directionCard).getByLabelText('عنوان مسیریابی'), { target: { value: 'یافتن فروشگاه' } });
    fireEvent.change(within(directionCard).getByLabelText('نشانی HTTPS مسیریابی'), { target: { value: 'https://www.google.com/maps/search/?api=1&query=example' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText(/پابرگ ذخیره شد/);
    expect(saveStorefrontFooter).toHaveBeenCalledWith(expect.objectContaining({ directions: { enabled: true, label: 'یافتن فروشگاه', url: 'https://www.google.com/maps/search/?api=1&query=example' } }));
    fireEvent.click(screen.getByRole('button', { name: 'بازنشانی پیش‌فرض' }));
    expect(within(directionCard).getByLabelText('عنوان مسیریابی')).toHaveValue('مسیریابی فروشگاه');
  });
  it('does not request settings before session restoration', () => {
    auth.isRestoring = true;
    render(<FooterSettingsRoute />);
    expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی نشست');
    expect(readStorefrontFooter).not.toHaveBeenCalled();
  });
  it('reports a load failure and reloads only after retry', async () => {
    vi.mocked(readStorefrontFooter).mockRejectedValueOnce(new Error('network unavailable'));
    render(<FooterSettingsRoute />);
    expect(await screen.findByText('دریافت تنظیمات انجام نشد.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    await screen.findByText('دسترسی سریع');
    expect(readStorefrontFooter).toHaveBeenCalledTimes(2);
  });
  it('ignores cancelled reads and does not display an error', async () => {
    vi.mocked(readStorefrontFooter).mockRejectedValueOnce(new ApiAbortError());
    render(<FooterSettingsRoute />);
    await act(async () => {});
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('در حال دریافت تنظیمات');
  });
  it('ignores a stale resolved request after unmount', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof readStorefrontFooter>>) => void;
    vi.mocked(readStorefrontFooter).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const { unmount } = render(<FooterSettingsRoute />);
    const signal = vi.mocked(readStorefrontFooter).mock.calls[0]?.[0];
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => resolve({ ...defaultStorefrontFooter(), version: 2, updatedAt: null }));
  });
  it.each(['STALE_VERSION', 'AUTH_REAUTHENTICATION_REQUIRED', 'NETWORK_UNKNOWN'])('reports save error %s without claiming success', async code => {
    const error = code === 'NETWORK_UNKNOWN' ? new Error('network') : new ApiClientError({ code, message: 'failed', requestId: 'request-1', statusCode: 409 });
    vi.mocked(saveStorefrontFooter).mockRejectedValueOnce(error);
    render(<FooterSettingsRoute />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'عنوان مسیریابی' }), { target: { value: 'راهنمای مکان' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    if (code === 'STALE_VERSION') {
      expect(await screen.findByText(/تنظیمات هم‌زمان تغییر کرده‌اند/)).toBeInTheDocument();
      await waitFor(() => expect(readStorefrontFooter).toHaveBeenCalledTimes(2));
    } else if (code === 'AUTH_REAUTHENTICATION_REQUIRED') {
      expect(await screen.findByText(/ورود دومرحله‌ای تازه لازم است/)).toBeInTheDocument();
    } else {
      expect(await screen.findByText(/نتیجهٔ ذخیره مشخص نیست/)).toBeInTheDocument();
    }
    expect(screen.queryByText(/پابرگ ذخیره شد/)).not.toBeInTheDocument();
  });
  it('independently enables and renames the iOS guidance without changing Android providers', async () => {
    render(<FooterSettingsRoute />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'نمایش راهنمای آیفون و آیپد' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان راهنمای آیفون و آیپد' }), { target: { value: 'نصب وب‌اپ آیفون' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText(/پابرگ ذخیره شد/);
    expect(saveStorefrontFooter).toHaveBeenCalledWith(expect.objectContaining({ iosInstall: { enabled: true, label: 'نصب وب‌اپ آیفون' }, androidApps: defaultStorefrontFooter().androidApps }));
  });
  it('does not load settings without permission', () => {
    auth.user.permissions = [];
    render(<FooterSettingsRoute />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
    expect(readStorefrontFooter).not.toHaveBeenCalled();
  });
});
