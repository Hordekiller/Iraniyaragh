import { render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalSearch } from '../GlobalSearch';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  permissions: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => '/dashboard',
}));

vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: { permissions: mocks.permissions },
    isAuthenticated: true,
  }),
}));

describe('GlobalSearch', () => {
  beforeEach(() => {
    mocks.permissions = [
      'orders.read',
      'catalog.read',
      'payments.read',
      'settings.manage',
      'reports.read',
    ];
  });

  afterEach(() => {
    mocks.push.mockReset();
  });

  it('opens the dialog on Ctrl+K', () => {
    render(<GlobalSearch />);
    expect(screen.queryByRole('dialog', { name: 'جستجوی سریع' })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'جستجوی سریع' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'عبارت جستجو' })).toBeInTheDocument();
  });

  it('opens via the trigger button', () => {
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));
    expect(screen.getByRole('dialog', { name: 'جستجوی سریع' })).toBeInTheDocument();
  });

  it('marks shipped module pages as live and keeps unimplemented sections disabled', () => {
    mocks.permissions = [...mocks.permissions, 'customers.read'];
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));

    expect(screen.getByRole('button', { name: /داشبورد عملیات/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^سفارش‌ها(?:\s|$)/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /سفارش‌های ساخت درب/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /کالا و SKU/ })).toBeEnabled();
    expect(screen.getByText('تنظیمات', { exact: true }).closest('[role="button"]')).toBeEnabled();
    expect(screen.getByRole('button', { name: /تنظیمات فاکتور/ })).toBeEnabled();

    expect(screen.getByRole('button', { name: /پرداخت‌ها/ })).toBeEnabled();
    expect(screen.getByText('مشتریان', { exact: true }).closest('[role="button"]')).toBeEnabled();
    expect(screen.getByText('باشگاه مشتریان', { exact: true }).closest('[role="button"]')).toBeEnabled();
    // The protected operational reports page is now registered in navigation.
    expect(screen.getByRole('button', { name: /گزارش‌های عملیاتی/ })).toBeEnabled();
  });

  it('filters results and jumps to the selected page', () => {
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'عبارت جستجو' }), {
      target: { value: 'داشبورد' },
    });

    fireEvent.click(screen.getByRole('button', { name: /داشبورد عملیات/ }));
    expect(mocks.push).toHaveBeenCalledWith('/dashboard');
  });

  it('navigates to the first non-planned result on Enter', () => {
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));

    const input = screen.getByRole('textbox', { name: 'عبارت جستجو' });
    fireEvent.change(input, { target: { value: 'داشبورد' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(mocks.push).toHaveBeenCalledWith('/dashboard');
  });

  it('does not expose or navigate a page without the required permission', () => {
    mocks.permissions = mocks.permissions.filter((permission) => permission !== 'reports.read');
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'عبارت جستجو' }), {
      target: { value: 'گزارش' },
    });

    expect(screen.queryByRole('button', { name: /گزارش‌های عملیاتی/ })).not.toBeInTheDocument();
    expect(screen.getByText(/نتیجه‌ای برای/)).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows an empty result message', () => {
    render(<GlobalSearch />);
    fireEvent.click(screen.getByRole('button', { name: 'جستجوی سریع در پنل' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'عبارت جستجو' }), {
      target: { value: 'چیزی که وجود ندارد' },
    });

    expect(screen.getByText(/نتیجه‌ای برای/)).toBeInTheDocument();
  });
});
