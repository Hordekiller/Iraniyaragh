import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import { StorefrontFooterPage } from './StorefrontFooterPage';
import { readStorefrontFooter, saveStorefrontFooter } from '@/lib/settings/storefront-footer-api';
const auth = vi.hoisted(() => ({ user: { userId: 'staff', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/storefront-footer-api', () => ({ readStorefrontFooter: vi.fn(), saveStorefrontFooter: vi.fn() }));
describe('footer settings editor', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    vi.mocked(readStorefrontFooter).mockResolvedValue({ ...defaultStorefrontFooter(), version: 2, updatedAt: null });
    vi.mocked(saveStorefrontFooter).mockImplementation(async ({ expectedVersion, ...config }) => ({ ...config, version: expectedVersion + 1, updatedAt: null }));
  });
  it('reorders, renames, hides and saves through the versioned API', async () => {
    render(<StorefrontFooterPage />);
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
  it('does not load settings without permission', () => {
    auth.user.permissions = [];
    render(<StorefrontFooterPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
    expect(readStorefrontFooter).not.toHaveBeenCalled();
  });
});
