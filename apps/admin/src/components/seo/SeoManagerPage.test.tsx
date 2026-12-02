import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listSeoPages, updateSeoPage } from '@/lib/seo/seo-api';
import { SeoManagerPage } from './SeoManagerPage';

const auth = { user: { permissions: ['catalog.read', 'catalog.write'] } };
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/seo/seo-api', () => ({ listSeoPages: vi.fn(), updateSeoPage: vi.fn() }));
vi.mock('./SeoAuditPanel', () => ({ SeoAuditPanel: () => <div>ممیزی آزمایشی</div> }));
vi.mock('@/components/settings/StorefrontAssetPicker', () => ({ StorefrontAssetPicker: () => <div>تصویر اشتراک‌گذاری</div> }));

const row = { key: 'home', version: 3, updatedAt: '2026-11-30T00:00:00Z', seoImageAssetId: null, seoTitle: null, seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null };

describe('SEO page editor', () => {
  beforeEach(() => {
    auth.user.permissions = ['catalog.read', 'catalog.write'];
    vi.mocked(listSeoPages).mockResolvedValue([row] as never);
    vi.mocked(updateSeoPage).mockResolvedValue({ ...row, version: 4, seoTitle: 'ایرانی یراق' } as never);
  });

  it('saves an approved override against the version shown to the editor', async () => {
    render(<SeoManagerPage />);
    expect(await screen.findByRole('textbox', { name: 'عنوان SEO' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ذخیرهٔ صفحه' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'عنوان SEO' }), { target: { value: 'ایرانی یراق' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'ذخیرهٔ صفحه' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ صفحه' }));
    await waitFor(() => expect(updateSeoPage).toHaveBeenCalledWith('home', expect.objectContaining({ expectedVersion: 3, seoTitle: 'ایرانی یراق', seoImageAssetId: null })));
    expect(await screen.findByText('متادیتای صفحه ذخیره شد.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ذخیرهٔ صفحه' })).toBeDisabled();
  });

  it('does not expose editing or load settings without catalog-read permission', async () => {
    auth.user.permissions = [];
    render(<SeoManagerPage />);
    expect(screen.getByText('مجوز مشاهدهٔ کاتالوگ لازم است.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ذخیرهٔ صفحه' })).not.toBeInTheDocument();
    expect(listSeoPages).not.toHaveBeenCalled();
  });
});
