import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_READ } from '@/lib/catalog/catalog-permissions';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { CategoriesView } from '../CategoriesView';

const mocks = vi.hoisted(() => ({
  user: { permissions: ['catalog.read', 'catalog.write'] },
  listCategories: vi.fn(),
  searchCategoryGuides: vi.fn(), getCategorySeo: vi.fn(), updateCategory: vi.fn(),
}));

vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({ user: mocks.user, isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn() }),
}));

vi.mock('@/lib/catalog/catalog-api', () => mocks);
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const categories = [
  { id: 'c1', name: 'قفل‌ها', slug: 'locks', parentId: null, productCount: 5 },
  { id: 'c2', name: 'دستگیره‌ها', slug: 'handles', parentId: 'c1', productCount: 2 },
];

describe('CategoriesView', () => {
  beforeEach(() => {
    mocks.user = { permissions: ['catalog.read', 'catalog.write'] };
  });

  it('renders categories with their parent names and creation action', async () => {
    mocks.listCategories.mockResolvedValue(categories);
    render(<FeedbackProvider><CategoriesView /></FeedbackProvider>);

    expect(await screen.findByText('دستگیره‌ها')).toBeInTheDocument();
    expect(screen.getAllByText('قفل‌ها').length).toBeGreaterThan(0);
    const row = screen.getByText('دستگیره‌ها').closest('tr');
    expect(within(row!).getByText('قفل‌ها')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /دسته‌بندی جدید/ })).toBeInTheDocument();
  });

  it('shows the forbidden state without catalog.read', async () => {
    mocks.user = { permissions: [] };
    render(<FeedbackProvider><CategoriesView /></FeedbackProvider>);

    expect(await screen.findByText('دسترسی ندارید')).toBeInTheDocument();
    expect(mocks.listCategories).not.toHaveBeenCalled();
  });

  it('hides creation and edit for read-only users', async () => {
    mocks.user = { permissions: [CATALOG_READ] };
    mocks.listCategories.mockResolvedValue(categories);
    render(<FeedbackProvider><CategoriesView /></FeedbackProvider>);

    await screen.findByText('دستگیره‌ها');
    expect(screen.queryByRole('button', { name: /دسته‌بندی جدید/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /مقاله‌های مرتبط/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ویرایش قفل‌ها' })).not.toBeInTheDocument();
    expect(screen.getByText(/فقط دسترسی خواندن/)).toBeInTheDocument();
  });

  it('opens the create dialog from the page header', async () => {
    mocks.listCategories.mockResolvedValue([]);
    render(<FeedbackProvider><CategoriesView /></FeedbackProvider>);

    await screen.findByText('دسته‌بندی‌ای ثبت نشده است');
    fireEvent.click(screen.getByRole('button', { name: /دسته‌بندی جدید/ }));
    expect(screen.getByRole('dialog', { name: 'دسته‌بندی جدید' })).toBeInTheDocument();
  });
});

const option = { id: 'one', title: 'راهنمای خرید', slug: 'buying' };
const other = { id: 'two', title: 'راهنمای نصب', slug: 'install' };

async function openGuides() {
  mocks.listCategories.mockResolvedValue(categories);
  render(<FeedbackProvider><CategoriesView /></FeedbackProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'مقاله‌های مرتبط با دستگیره‌ها' }));
}

it('searches, orders, labels and removes links without submitting category fields', async () => {
  mocks.getCategorySeo.mockResolvedValueOnce({ guides: [{ postId: 'one', post: option }, { postId: 'hidden', post: null }] });
  mocks.searchCategoryGuides.mockResolvedValue({ items: [option, other], hasMore: false });
  mocks.updateCategory.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({});
  await openGuides();
  fireEvent.click(await screen.findByLabelText(/حذف از فهرست .*غیرفعال/));
  fireEvent.change(screen.getByLabelText('جست‌وجوی مقاله‌های منتشرشده'), { target: { value: ' نصب ' } });
  fireEvent.click(await screen.findByText(/افزودن راهنمای نصب/));
  expect(mocks.searchCategoryGuides).toHaveBeenCalledWith('نصب', 1, expect.any(AbortSignal));
  expect(screen.getByText(/افزودن راهنمای خرید/)).toBeDisabled();
  fireEvent.click(screen.getByText('بستن نتایج'));
  fireEvent.click(screen.getByLabelText(/پایین‌تر بردن 1/));
  fireEvent.click(screen.getByLabelText(/بالاتر بردن 2/));
  fireEvent.click(screen.getByLabelText(/بالاتر بردن 2/));
  fireEvent.change(screen.getByLabelText('متن لینک 1'), { target: { value: '  نصب  ' } });
  fireEvent.click(screen.getByText('ذخیرهٔ مقاله‌ها'));
  expect(await screen.findByText(/ذخیره تأیید نشد/)).toBeInTheDocument();
  expect(mocks.updateCategory).toHaveBeenCalledWith('c2', { guides: [{ postId: 'two', label: 'نصب' }, { postId: 'one', label: null }] });
  fireEvent.click(screen.getByText('ذخیرهٔ مقاله‌ها'));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('retries search and navigates results, including empty pages', async () => {
  mocks.getCategorySeo.mockResolvedValueOnce({ guides: [] });
  mocks.searchCategoryGuides.mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ items: [option], hasMore: true })
    .mockResolvedValueOnce({ items: [], hasMore: false })
    .mockResolvedValueOnce({ items: [option], hasMore: true });
  await openGuides();
  fireEvent.focus(await screen.findByLabelText('جست‌وجوی مقاله‌های منتشرشده'));
  fireEvent.click(await screen.findByText('تلاش دوباره'));
  fireEvent.click(await screen.findByText('نتایج بعدی'));
  expect(await screen.findByText('مقاله‌ای یافت نشد.')).toBeInTheDocument();
  fireEvent.click(screen.getByText('نتایج قبلی'));
  expect(await screen.findByText(/افزودن راهنمای خرید/)).toBeEnabled();
  fireEvent.click(screen.getByText('انصراف'));
});

it('blocks replacement if the selected list could not be loaded', async () => {
  mocks.getCategorySeo.mockResolvedValueOnce({});
  await openGuides();
  expect(await screen.findByText(/بارگیری مقاله‌های دسته ناموفق/)).toBeInTheDocument();
  expect(screen.getByText('ذخیرهٔ مقاله‌ها')).toBeDisabled();
});
