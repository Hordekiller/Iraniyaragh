import { describe, expect, it } from 'vitest';
import { filterNavigationByPermissions, navigation, type NavigationGroup } from '../navigation';

const groups: NavigationGroup[] = [
  {
    label: 'عمومی',
    items: [{ label: 'داشبورد', href: '/dashboard', icon: {} as never }],
  },
  {
    label: 'عملیات',
    items: [
      { label: 'سفارش‌ها', href: '/orders', icon: {} as never, permission: 'orders.read' },
      { label: 'پرداخت‌ها', href: '/payments', icon: {} as never, permission: 'payments.read' },
    ],
  },
  {
    label: 'مدیریت',
    items: [{ label: 'نقش‌ها', href: '/access', icon: {} as never, permission: 'roles.manage' }],
  },
];

describe('filterNavigationByPermissions', () => {
  it('keeps open and granted entries while collapsing denied groups', () => {
    const result = filterNavigationByPermissions(groups, ['orders.read']);
    expect(result.map((group) => group.label)).toEqual(['عمومی', 'عملیات']);
    expect(result[1].items.map((item) => item.href)).toEqual(['/orders']);
  });

  it('fails closed for every gated entry when permissions are empty', () => {
    expect(filterNavigationByPermissions(groups, []).map((group) => group.label)).toEqual(['عمومی']);
  });

  it('does not mutate the shared navigation input', () => {
    const before = JSON.stringify(groups);
    filterNavigationByPermissions(groups, ['payments.read']);
    expect(JSON.stringify(groups)).toBe(before);
  });

  it('gates the operational dashboard with the canonical reports permission', () => {
    const dashboard = navigation
      .flatMap((group) => group.items)
      .find((item) => item.href === '/dashboard');

    expect(dashboard?.permission).toBe('reports.read');
    expect(filterNavigationByPermissions(navigation, []).flatMap((group) => group.items))
      .not.toContainEqual(expect.objectContaining({ href: '/dashboard' }));
    expect(filterNavigationByPermissions(navigation, ['reports.read']).flatMap((group) => group.items))
      .toContainEqual(expect.objectContaining({ href: '/dashboard' }));
  });

  it('exposes the shipments reader as a live entry gated on shipments.read', () => {
    const shipments = navigation
      .flatMap((group) => group.items)
      .find((item) => item.href === '/shipments');

    expect(shipments).toBeDefined();
    expect(shipments?.permission).toBe('shipments.read');
    expect(shipments?.status).toBeUndefined();
    expect(filterNavigationByPermissions(navigation, ['orders.read']).flatMap((group) => group.items))
      .not.toContainEqual(expect.objectContaining({ href: '/shipments' }));
    expect(filterNavigationByPermissions(navigation, ['shipments.read']).flatMap((group) => group.items))
      .toContainEqual(expect.objectContaining({ href: '/shipments' }));
  });
});

describe('newsletter navigation', () => {
  it('advertises the newsletter only under the existing settings permission', () => {
    const entry = { href: '/settings/inbox-campaigns', label: 'خبرنامه و کمپین‌ها', permission: 'settings.manage' };
    expect(filterNavigationByPermissions(navigation, ['orders.read']).flatMap(group => group.items))
      .not.toContainEqual(expect.objectContaining(entry));
    expect(filterNavigationByPermissions(navigation, ['settings.manage']).flatMap(group => group.items))
      .toContainEqual(expect.objectContaining(entry));
  });
});
