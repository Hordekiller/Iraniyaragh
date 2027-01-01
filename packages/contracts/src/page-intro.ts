/** Identical built-in text for the staff preview and the storefront fallback. */
export const PAGE_INTROS = {
  'terms': 'این صفحه شرایطی را که پیش از نهایی‌کردن سفارش باید بدانید خلاصه می‌کند. متن‌هایی که هنوز از سوی فروشنده اعلام نشده‌اند صریحاً مشخص شده‌اند و فروشگاه آن‌ها را از خود نمی‌سازد.',
  'help': 'از انتخاب کالا تا پیگیری سفارش، موضوع را جست‌وجو کنید یا یکی از راهنماهای پایین صفحه را باز کنید.',
  'help-checkout': 'ثبت نشانی تحویل، انتخاب روش ارسال و ثبت سفارش.',
  'help-payment': 'پرداخت با درگاه زرین‌پال و اینکه پرداخت موفق چگونه تأیید می‌شود.',
  'help-returns-support': 'حق انصراف خرید آنلاین، پیگیری کالای معیوب یا مغایر، روش بازفرستادن و شرایط گارانتی.',
  'about': 'آشنایی با فروشگاه ایرانی یراق؛ کاتالوگ یراق‌آلات کابینت و ابزار، انتخاب تنوع کالا و سفارش ساخت درب با ابعاد دلخواه.',
  'contact': 'راه‌های ارتباط با ایرانی یراق، اطلاعات فروشنده و مسیر راهنمای خرید، پیگیری سفارش و پشتیبانی مشتریان.',
  'help-find-products': 'دسته‌بندی، جستجو، پرفروش‌ها و انتخاب تنوع محصول.',
  'help-compare-wishlist': 'مدل‌ها را کنار هم بسنجید و کالاهای دلخواه را برای بعد نگه دارید.',
  'help-find-products-faq-answer': 'عبارت کوتاه‌تر یا ساده‌تری بنویسید، یا از دسته‌بندی‌ها بگردید. اگر کالای مورد نظر در فروشگاه نباشد، نمایش داده نمی‌شود.',
  'help-compare-wishlist-body': 'در صفحهٔ کالا روی قلب بزنید. از بخش «علاقه‌مندی‌ها» در فروشگاه، کالا را دوباره باز کنید. برای برداشتن آن، قلب را دوباره بزنید. اگر کالا دیگر در دسترس نیست، از گزینهٔ حذف در فهرست استفاده کنید.',
} as const;
export const HELP_EDITORIAL_KEYS = ['help-find-products', 'help-compare-wishlist', 'help-find-products-faq-answer', 'help-compare-wishlist-body'] as const;
export type HelpEditorial = Partial<Record<typeof HELP_EDITORIAL_KEYS[number], string>>;
export type PageIntroKey = keyof typeof PAGE_INTROS;
export type PageIntroCommand = { expectedVersion: number } & (
  | { action: 'draft'; text: string | null }
  | { action: 'restore'; source: number }
  | { action: 'publish' }
);
export interface PageIntroState {
  version: number;
  draft: string | null;
  published: string | null;
  history: Array<{ version: number; published: string | null; createdAt: string }>;
}
