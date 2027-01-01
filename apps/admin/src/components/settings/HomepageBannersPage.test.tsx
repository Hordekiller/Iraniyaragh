import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomepageBannersPage } from './HomepageBannersPage';
import { readHomepageBanners, saveHomepageBanners } from '@/lib/settings/homepage-banners-api';

const auth = vi.hoisted(() => ({ user: { userId: 'operator', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/homepage-banners-api', () => ({ readHomepageBanners: vi.fn(), saveHomepageBanners: vi.fn() }));

const media = [{ id: 'm1', url: 'https://cdn.test/m1.webp', width: 1200, height: 600, alt: 'لولا', productName: 'لولا ۳۵' }];
const banner = { id: 'b1', title: 'لولا کابینت', subtitle: null, ctaLabel: 'مشاهده', href: '/categories/hinges', desktopMediaId: 'm1', mobileMediaId: null, imageAlt: 'لولا', enabled: true, publishAt: null, unpublishAt: null };
const config = { version: 4, updatedAt: null, banners: [{ ...banner, desktopImage: media[0], mobileImage: null }] };

describe('homepage banner settings', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    vi.mocked(readHomepageBanners).mockReset().mockResolvedValue({ config, media } as never);
    vi.mocked(saveHomepageBanners).mockReset().mockResolvedValue({ ...config, version: 5 } as never);
  });

  it('loads banners with a live preview and saves the edit with version and idempotency key', async () => {
    render(<HomepageBannersPage />);
    const title = await screen.findByLabelText(/^عنوان/);
    expect(screen.getAllByLabelText('پیش‌نمایش زنده')).toHaveLength(1);
    fireEvent.change(title, { target: { value: 'ریل کشو' } });
    expect(screen.getAllByText('ریل کشو').length).toBeGreaterThan(1); // form + preview
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
    await screen.findByText('بنرها ذخیره شدند.');
    expect(saveHomepageBanners).toHaveBeenCalledWith({ expectedVersion: 4, banners: [{ ...banner, title: 'ریل کشو' }] }, expect.stringMatching(/^homepage-banners-/));
  });

  it('caps the four original plus two standalone banner slots and allows disabling individually', async () => {
    render(<HomepageBannersPage />);
    await screen.findByLabelText(/^عنوان/);
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: 'افزودن بنر' }));
    expect(screen.getByRole('button', { name: 'افزودن بنر' })).toBeDisabled();
    expect(screen.getAllByRole('switch', { name: 'فعال' })).toHaveLength(6);
    expect(screen.getAllByRole('combobox', { name: 'جایگاه بنر' })[0]!.closest('fieldset')).toBeTruthy();
  });

  it('does not read or write without settings.manage', () => {
    auth.user.permissions = [];
    render(<HomepageBannersPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
    expect(readHomepageBanners).not.toHaveBeenCalled();
  });
});

it('shows a removed target and saves the explicitly selected real category ID', async () => {
  auth.user.permissions = ['settings.manage'];
  const placed = { ...config.banners[0], placement: 'AFTER_RAILS', afterCategoryId: 'gone' };
  vi.mocked(readHomepageBanners).mockResolvedValueOnce({ config: { ...config, banners: [placed] }, media,
    categories: [{ id: 'stable', name: 'یراق', slug: 'new-name' }] } as never);
  vi.mocked(saveHomepageBanners).mockResolvedValueOnce(config);
  render(<HomepageBannersPage />);
  const select = await screen.findByRole('combobox', { name: 'جایگاه بنر' });
  expect(select).toHaveTextContent('gone');
  fireEvent.mouseDown(select);
  fireEvent.click(await screen.findByRole('option', { name: /new-name/ }));
  fireEvent.click(screen.getByRole('button', { name: 'ذخیره و انتشار' }));
  await screen.findByText('بنرها ذخیره شدند.');
  expect(saveHomepageBanners).toHaveBeenCalledWith({ expectedVersion: 4, banners: [{ ...banner, afterCategoryId: 'stable' }] }, expect.any(String));
});

it('does not silently assign a category when the grid is full', async () => {
  auth.user.permissions = ['settings.manage'];
  const grid = Array.from({ length: 4 }, (_, i) => ({ ...config.banners[0], id: 'b' + i }));
  vi.mocked(readHomepageBanners).mockResolvedValueOnce({ config: { ...config, banners: grid }, media, categories: [] } as never);
  render(<HomepageBannersPage />);
  await screen.findAllByLabelText(/^عنوان/);
  fireEvent.click(screen.getByRole('button', { name: 'افزودن بنر' }));
  expect(screen.getByText('دسته را انتخاب کنید.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'ذخیره و انتشار' })).toBeDisabled();
});
