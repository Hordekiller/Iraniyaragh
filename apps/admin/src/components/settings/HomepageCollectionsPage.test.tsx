import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomepageCollectionsPage } from './HomepageCollectionsPage';
import { readHomepageCollections, saveHomepageCollections } from '@/lib/settings/homepage-collections-api';

const auth = vi.hoisted(() => ({ user: { userId: 'operator', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/homepage-collections-api', () => ({ readHomepageCollections: vi.fn(), saveHomepageCollections: vi.fn() }));

const categoryRows = [
  { id: 'cabinet', name: 'کابینت', slug: 'cabinet', parentId: null, productCount: 3 },
  { id: 'hinges', name: 'لولا', slug: 'hinges', parentId: 'cabinet', productCount: 2 },
  { id: 'handles', name: 'دستگیره', slug: 'handles', parentId: 'cabinet', productCount: 1 },
];
const config = { version: 2, updatedAt: null, sections: [{ categoryId: 'hinges', sortBy: 'NEWEST' as const }] };

describe('homepage category carousel settings', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage'];
    vi.mocked(readHomepageCollections).mockReset().mockResolvedValue({ config, categories: categoryRows });
    vi.mocked(saveHomepageCollections).mockReset().mockResolvedValue({ ...config, version: 3 });
  });

  it('loads editable nested categories, describes truthful ranking, and saves ordered choices with version and idempotency', async () => {
    render(<HomepageCollectionsPage />);
    expect(await screen.findByText('دسته‌بندی‌های قابل نمایش را انتخاب و ترتیب و معیار هر کاروسل را تعیین کنید.')).toBeInTheDocument();
    expect(screen.getByText(/لغوها و مرجوعی ثبت‌شده از رتبه کم می‌شوند/)).toBeInTheDocument();
    expect(screen.getByText('بخش 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ چیدمان' }));
    await screen.findByText('چیدمان صفحهٔ اصلی ذخیره شد.');
    expect(saveHomepageCollections).toHaveBeenCalledWith({ expectedVersion: 2, sections: config.sections }, expect.stringMatching(/^homepage-collections-/));
  });

  it('edits and saves benefits through the same versioned settings command', async () => {
    const benefits = [
  {
    "id": "consultation",
    "title": "مشاوره تخصصی",
    "subtitle": "راهنمای انتخاب یراق",
    "href": "/help",
    "enabled": true
  },
  {
    "id": "local-online",
    "title": "خرید حضوری و آنلاین",
    "subtitle": "فروشگاه ایرانی یراق در کرج",
    "href": "/about",
    "enabled": true
  },
  {
    "id": "project",
    "title": "تأمین پروژه‌ای",
    "subtitle": "برای همکاران و کابینت‌سازان",
    "href": "/help",
    "enabled": true
  }
] as import('@iranyaragh/contracts').HomepageBenefit[];
    vi.mocked(readHomepageCollections).mockResolvedValue({ config: { ...config, benefits }, categories: categoryRows });
    vi.mocked(saveHomepageCollections).mockResolvedValue({ ...config, benefits, version: 3 });
    render(<HomepageCollectionsPage />);
    const titles = await screen.findAllByLabelText(/^عنوان مزیت/);
    fireEvent.change(titles[0]!, { target: { value: 'راهنمای انتخاب' } });
    fireEvent.change(screen.getAllByLabelText(/^توضیح مزیت/)[0]!, { target: { value: 'پرسش از فروشگاه' } });
    fireEvent.click(screen.getAllByLabelText('فعال')[0]!);
    fireEvent.mouseDown(screen.getAllByRole('combobox', { name: 'مقصد مزیت' })[0]!);
    fireEvent.click(await screen.findByRole('option', { name: 'ارتباط با فروشگاه' }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ چیدمان' }));
    await screen.findByText('چیدمان صفحهٔ اصلی ذخیره شد.');
    expect(saveHomepageCollections).toHaveBeenCalledWith({ expectedVersion: 2, sections: config.sections, benefits: [{ ...benefits[0], title: 'راهنمای انتخاب', subtitle: 'پرسش از فروشگاه', enabled: false, href: '/contact' }, ...benefits.slice(1)] }, expect.stringMatching(/^homepage-collections-/));
  });

  it('does not read or write settings when the operator lacks settings.manage', () => {
    auth.user.permissions = [];
    render(<HomepageCollectionsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('مجوز مدیریت تنظیمات لازم است.');
    expect(readHomepageCollections).not.toHaveBeenCalled();
    expect(saveHomepageCollections).not.toHaveBeenCalled();
  });

  it('keeps the same command key and payload after an ambiguous save result', async () => {
    vi.mocked(saveHomepageCollections).mockRejectedValueOnce(new Error('network unavailable'));
    render(<HomepageCollectionsPage />);
    await screen.findByText('بخش 1');
    fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ چیدمان' }));
    await screen.findByText(/نتیجهٔ ذخیره مشخص نیست/);
    fireEvent.click(screen.getByRole('button', { name: 'بررسی و تکرار همان ذخیره' }));
    await screen.findByText('چیدمان صفحهٔ اصلی ذخیره شد.');
    expect(vi.mocked(saveHomepageCollections).mock.calls[1]).toEqual(vi.mocked(saveHomepageCollections).mock.calls[0]);
  });
});
