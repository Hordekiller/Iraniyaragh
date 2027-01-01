import {
  CalendarX2,
  DoorOpen,
  Boxes,
  Building2,
  ClipboardCheck,
  CreditCard,
  FileClock,
  BadgePercent,
  Gauge,
  Handshake,
  MessageSquareText,
  MonitorSmartphone,
  Newspaper,
  PackageSearch,
  ChartNoAxesCombined,
  ReceiptText,
  BookmarkCheck,
  Send,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Users,
  Warehouse,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type NavigationItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: string;
  anyPermission?: readonly string[];
  status?: 'planned';
};

export type NavigationGroup = {
  label: string;
  items: NavigationItem[];
};

/**
 * Build the presentation navigation for one authenticated principal without
 * mutating the shared configuration. Permission-less entries remain visible;
 * gated entries and now-empty groups are removed fail-closed.
 */
export function filterNavigationByPermissions(
  groups: readonly NavigationGroup[],
  permissions: readonly string[],
): NavigationGroup[] {
  const allowed = new Set(permissions);
  return groups.flatMap((group) => {
    const items = group.items.filter(
      (item) => (item.permission === undefined || allowed.has(item.permission)) &&
      (item.anyPermission === undefined || item.anyPermission.some(permission => allowed.has(permission))),
    );
    return items.length > 0 ? [{ ...group, items }] : [];
  });
}

export const navigation: NavigationGroup[] = [
  {
    label: 'نمای کلی',
    items: [
      {
        label: 'داشبورد عملیات',
        href: '/dashboard',
        icon: Gauge,
        permission: 'reports.read',
      },
    ],
  },
  {
    label: 'فروش و مشتری',
    items: [
      { label: 'فروش و فاکتور جدید', href: '/orders/new', icon: ShoppingBag, permission: 'orders.manage' },
      { label: 'سفارش‌ها', href: '/orders', icon: ShoppingBag, permission: 'orders.read' },
      { label: 'پرداخت‌ها', href: '/payments', icon: CreditCard, permission: 'payments.read' },
      { label: 'فاکتورهای صادرشده', href: '/invoices/documents', icon: ReceiptText, permission: 'invoices.read' },
      { label: 'پیش‌فاکتورها', href: '/invoices', icon: ReceiptText, permission: 'invoices.read' },
      { label: 'مشتریان', href: '/customers', icon: Users, permission: 'customers.read' },
      { label: 'ارسال‌ها', href: '/shipments', icon: Truck, permission: 'shipments.read' },
      { label: 'مرجوعی‌ها', href: '/returns', icon: PackageSearch, permission: 'returns.read' },
    ],
  },
  {
    label: 'بازاریابی',
    items: [
      { label: 'تخفیف‌ها و کمپین‌ها', href: '/marketing/promotions', icon: BadgePercent, permission: 'promotions.read' },
    ],
  },
  {
    label: 'مدیریت ساخت درب',
    items: [
      { label: 'سفارش‌های ساخت درب', href: '/custom-doors/orders', icon: DoorOpen, permission: 'orders.read' },
      { label: 'مدل‌های درب', href: '/custom-doors/models', icon: DoorOpen, permission: 'catalog.read' },
      { label: 'انواع شیشه', href: '/custom-doors/glass', icon: Boxes, permission: 'catalog.read' },
      { label: 'پروفیل‌ها', href: '/custom-doors/profiles', icon: Boxes, permission: 'catalog.read' },
      { label: 'یراق‌آلات و قطعات', href: '/custom-doors/hardware', icon: Wrench, permission: 'catalog.read' },
      { label: 'تعرفه ساخت و مونتاژ', href: '/custom-doors/labor', icon: Settings2, permission: 'catalog.read' },
      { label: 'قوانین قیمت‌گذاری', href: '/custom-doors/rules', icon: Settings2, permission: 'catalog.read' },
      { label: 'وضعیت تولید', href: '/custom-doors/production', icon: ClipboardCheck, permission: 'orders.read' },
      { label: 'گزارش‌های ساخت درب', href: '/custom-doors/reports', icon: ChartNoAxesCombined, permission: 'reports.read' },
    ],
  },
  {
    label: 'گزارش‌ها',
    items: [
      {
        label: 'گزارش‌های عملیاتی',
        href: '/reports',
        icon: ChartNoAxesCombined,
        permission: 'reports.read',
      },
    ],
  },
  {
    label: 'کالا و انبار',
    items: [
      { label: 'جستجوی فروشگاه', href: '/catalog/search', icon: PackageSearch, permission: 'catalog.read' },
      { label: 'کالا و SKU', href: '/catalog', icon: PackageSearch, permission: 'catalog.read' },
      { label: 'دسته‌بندی و زیرمجموعه‌ها', href: '/catalog/categories', icon: Boxes, permission: 'catalog.read' },
      { label: 'برندها', href: '/catalog/brands', icon: BookmarkCheck, permission: 'catalog.read' },
      { label: 'ویژگی‌ها و گزینه‌ها', href: '/catalog/attributes', icon: Settings2, permission: 'catalog.read' },
      { label: 'انبارها', href: '/warehouses', icon: Building2, permission: 'inventory.read' },
      { label: 'موجودی و گردش', href: '/inventory', icon: Boxes, permission: 'inventory.read' },
      { label: 'رزروها', href: '/reservations', icon: BookmarkCheck, permission: 'inventory.read' },
      { label: 'انتقال‌ها', href: '/transfers', icon: ReceiptText, permission: 'inventory.transfer' },
      { label: 'انبارگردانی', href: '/stocktakes', icon: ClipboardCheck, permission: 'stocktake.read' },
    ],
  },
  {
    label: 'محتوا',
    items: [
      { label: 'مدیریت SEO', href: '/seo', icon: ChartNoAxesCombined, permission: 'catalog.read' },
      { label: 'مقالات وبلاگ', href: '/blog', icon: Newspaper, permission: 'blog.read' },
      { label: 'نظرات مشتریان', href: '/reviews', icon: MessageSquareText, permission: 'reviews.read' },
    ],
  },
  {
    label: 'تأمین و خرید',
    items: [
      { label: 'تأمین‌کنندگان', href: '/suppliers', icon: Handshake, permission: 'suppliers.read' },
      { label: 'سفارش‌های خرید', href: '/purchase-orders', icon: ReceiptText, permission: 'purchasing.read' },
    ],
  },
  {
    label: 'سیستم',
    items: [
      { label: 'نقش‌ها و دسترسی', href: '/access', icon: ShieldCheck, permission: 'roles.manage' },
      { label: 'گزارش ممیزی', href: '/audit', icon: FileClock, permission: 'audit.read' },
      { label: 'سرویس پیامک', href: '/settings/sms', icon: Send, permission: 'settings.manage' },
      { label: 'تعرفهٔ ارسال و بسته‌بندی', href: '/settings/shipping', icon: Truck, anyPermission: ['settings.manage', 'shipping.packages.read', 'shipping.tariffs.read'] },
      { label: 'مهلت مرجوعی و تعطیلات', href: '/settings/returns', icon: CalendarX2, permission: 'settings.manage' },
      { label: 'تنظیمات فاکتور', href: '/settings/invoices', icon: ReceiptText, permission: 'settings.manage' },
      { label: 'روش هزینهٔ انبار', href: '/settings/inventory-cost', icon: Warehouse, permission: 'settings.manage' },
      { label: 'باشگاه مشتریان', href: '/settings/loyalty', icon: ReceiptText, permission: 'settings.manage' },
      { label: 'کانال‌های فروش', href: '/settings/sales-channels', icon: ReceiptText, permission: 'settings.manage' },
      { label: 'مدیریت فروشگاه', href: '/settings/shop', icon: ShoppingBag, permission: 'settings.manage' },
      { label: 'اعلان‌های فروشگاه', href: '/settings/commerce-alerts', icon: ShoppingBag, permission: 'settings.manage' },
      { label: 'خبرنامه و کمپین‌ها', href: '/settings/inbox-campaigns', icon: ReceiptText, permission: 'settings.manage' },
      { label: 'چیدمان صفحهٔ اصلی', href: '/settings/homepage', icon: Settings2, permission: 'settings.manage' },
      { label: 'بنرهای تبلیغاتی', href: '/settings/banners', icon: Settings2, permission: 'settings.manage' },
      { label: 'استوری و هایلایت', href: '/settings/highlights', icon: Settings2, permission: 'settings.manage' },
      { label: 'اسلایدر بالای صفحه', href: '/settings/hero', icon: Settings2, permission: 'settings.manage' },
      { label: 'متن صفحه‌های عمومی', href: '/settings/public-content', icon: Settings2, permission: 'settings.manage' },
      { label: 'راهنمای تعاملی مشتری', href: '/settings/customer-helper', icon: Settings2, permission: 'settings.manage' },
      { label: 'پیوندها و پابرگ فروشگاه', href: '/settings/footer', icon: Settings2, permission: 'settings.manage' },
      { label: 'راه‌های ارتباطی شناور', href: '/settings/contacts', icon: Settings2, permission: 'settings.manage' },
      { label: 'نشست‌ها و دستگاه‌ها', href: '/settings/sessions', icon: MonitorSmartphone },
      { label: 'تنظیمات', href: '/settings', icon: Settings2, permission: 'settings.manage' },
    ],
  },
];
