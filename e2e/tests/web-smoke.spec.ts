import type { Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';
import {
  createExternalRequestsTracker,
  isMobile,
  signInFixtureCustomer,
  tap,
} from './helpers';

async function openStorefrontFooter(page: Page) {
  // This suite runs the standalone Next server, not the production nginx
  // same-origin API proxy. Forward only this public read to the genuine
  // disposable API; preserve its status and body (never fabricate a seal).
  const origin = new URL(page.url()).origin;
  const api = new URL(process.env.API_E2E_URL ?? 'http://127.0.0.1:4000');
  await page.route(url => url.origin === origin && url.pathname === '/api/v1/catalog/storefront-contacts' &&
    (url.search === '' || url.search === '?includeTrustBadges=1'), async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const requested = new URL(route.request().url());
    const upstream = await page.request.get(new URL(requested.pathname + requested.search, api).href, { maxRedirects: 0 });
    await route.fulfill({ status: upstream.status(), contentType: upstream.headers()['content-type'], body: await upstream.body() });
  });
  const footer = page.getByRole('contentinfo');
  const disclosure = footer.locator('details');
  await expect(disclosure).toHaveJSProperty('open', false);
  await disclosure.locator('summary').click();
  await expect(disclosure).toHaveJSProperty('open', true);
  return footer;
}

test.describe('web: storefront shell', () => {
  test('remains usable while the approved Enamad image request is pending', async ({ page }) => {
    const logo = 'https://trustseal.enamad.ir/logo.aspx?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3';
    // Model an unavailable external image without fabricating a successful
    // issuer response; the isolated API read remains genuine.
    await page.route(logo, () => {});
    const network = createExternalRequestsTracker(page);
    // Lazy loading may start before navigation finishes. Observe first so an
    // already-started seal request cannot be missed on slower CI navigation.
    const imageRequest = page.waitForRequest(logo);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const footer = await openStorefrontFooter(page);
    await footer.getByRole('img', { name: 'نماد اعتماد الکترونیکی ایرانی یراق' }).scrollIntoViewIfNeeded();
    expect((await imageRequest).resourceType()).toBe('image');
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('link', { name: 'نماد اعتماد الکترونیکی ایرانی یراق؛ باز شدن در پنجرهٔ جدید' })).toBeVisible();
    // Preserve the tracker across full document replacement, like the real
    // admin-to-homepage-to-product description journey.
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('banner')).toBeVisible();
    const reopenedFooter = await openStorefrontFooter(page);
    await reopenedFooter.getByRole('img', { name: 'نماد اعتماد الکترونیکی ایرانی یراق' }).scrollIntoViewIfNeeded();
    // A new document's application requests must still block readiness even
    // when the preceding document's abandoned prefetches have been retired.
    let hold!: (route: Route) => void;
    const held = new Promise<Route>(resolve => { hold = resolve; });
    await page.route('**/__e2e/readiness.js', route => hold(route));
    await page.evaluate(() => {
      const script = document.createElement('script');
      script.src = '/__e2e/readiness.js'; document.head.append(script);
    });
    const route = await held;
    const verification = network.assertNone();
    const finishedEarly = await Promise.race([
      verification.then(() => true),
      new Promise<false>(resolve => setTimeout(() => resolve(false), 150)),
    ]);
    expect(finishedEarly, 'Current document application requests must remain tracked').toBe(false);
    await route.fulfill({ contentType: 'application/javascript', body: '' });
    await verification;
  });

  test('renders the RTL storefront with landmarks and core content', async ({ page }) => {
    const network = createExternalRequestsTracker(page);

    await page.goto('/');

    await expect(page).toHaveTitle(/ایرانی یراق/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();

    if (!isMobile(page)) {
      await expect(page.getByRole('link', { name: /خانه/ }).first()).toBeVisible();
    }

    await expect(page.getByRole('heading', { name: 'دسته‌بندی کالاها' })).toBeVisible();
    const categoryCarousels = page.locator('section[aria-labelledby^="home-category-"]');
    await expect(categoryCarousels.first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /خبرنامه/ })).toHaveCount(0);

    const footer = await openStorefrontFooter(page);
    // Unconfirmed contact and business claims must not reach the storefront.
    // The e2e build sets no `VITE_SITE_*` values, so the shell renders the
    // "not published yet" note instead of a placeholder address or number.
    await expect(footer.getByText('اطلاعات تماس فروشگاه هنوز منتشر نشده است.')).toBeVisible();
    await expect(page.getByText(/کابینت‌سازان/)).toHaveCount(0);
    await expect(page.getByText(/ارسال رایگان برای خرید بالای/)).toHaveCount(0);
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);

    const seal = footer.getByRole('link', { name: 'نماد اعتماد الکترونیکی ایرانی یراق؛ باز شدن در پنجرهٔ جدید' });
    await expect(seal).toHaveAttribute('href', 'https://trustseal.enamad.ir/?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3');
    await expect(seal).toHaveAttribute('target', '_blank');
    await expect(seal).toHaveAttribute('rel', 'noopener');
    await expect(seal).toHaveAttribute('referrerpolicy', 'origin');
    const sealImage = seal.getByRole('img', { name: 'نماد اعتماد الکترونیکی ایرانی یراق' });
    await expect(sealImage).toHaveAttribute('src', 'https://trustseal.enamad.ir/logo.aspx?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3');
    await expect(sealImage).toHaveAttribute('referrerpolicy', 'origin');
    await expect(sealImage).toHaveAttribute('code', 'rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3');

    await network.assertNone();
  });

  test('live catalog category cards navigate to their real routes', async ({ page }) => {
    const network = createExternalRequestsTracker(page);

    await page.goto('/');

    await tap(page.locator('section#categories').getByRole('link', { name: 'ابزار برقی' }));
    await expect(page).toHaveURL(/\/categories\/power-tools$/);
    await expect(page.getByRole('heading', { name: 'ابزار برقی', level: 1, exact: true })).toBeVisible();

    await network.assertNone();
  });

  test('product card opens its route and adds to cart with a toast', async ({ page }) => {
    const network = createExternalRequestsTracker(page);

    await signInFixtureCustomer(page);

    await tap(page.getByRole('link', { name: /دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰/ }).first());

    await expect(page).toHaveURL(/\/products\//);
    await expect(page.getByRole('button', { name: 'افزودن به سبد خرید', exact: true })).toBeVisible();
    await expect(page.getByText('موجود در انبار')).toBeVisible();

    await tap(page.getByRole('button', { name: 'افزودن به سبد خرید', exact: true }));
    await expect(page.getByText('به سبد خرید افزوده شد')).toBeVisible();

    await network.assertNone();
  });

  test('adds one as a guest from the homepage and changes quantity in the cart', async ({ page }) => {
    const product = 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰';
    await page.goto('/');
    const card = page.locator('[data-shop-list^="home-category-"] [data-shop-product]').filter({ has: page.getByRole('heading', { name: product, exact: true }) }).first();
    const add = card.getByRole('button', { name: `افزودن به سبد خرید: ${product}`, exact: true });
    const details = card.getByRole('link', { name: `دیدن محصول: ${product}`, exact: true });
    await expect(details).toHaveAttribute('href', '/products/ronix-2210-hammer-drill');
    await expect(add).toBeEnabled();
    await expect(details).toBeVisible();
    const [addBox, detailsBox] = await Promise.all([add.boundingBox(), details.boundingBox()]);
    expect(addBox!.x).toBeGreaterThanOrEqual(detailsBox!.x + detailsBox!.width);
    expect(Math.abs(addBox!.y - detailsBox!.y)).toBeLessThan(2);
    expect(Math.min(addBox!.height, detailsBox!.height)).toBeGreaterThanOrEqual(44);
    await tap(add);
    await expect(page.getByRole('status').filter({ hasText: 'می‌تونی تعداد رو داخل سبد خرید تغییر بدی.' })).toBeVisible();
    await expect(page).toHaveURL(url => url.pathname === '/');
    await tap(page.getByRole('link', { name: /سبد خرید، ۱ کالا/ }));
    await expect(page).toHaveURL(/\/cart$/);
    const quantity = page.getByRole('textbox', { name: /^تعداد محصول/ }).first();
    await expect(quantity).toHaveValue('۱');
    await tap(page.getByRole('button', { name: /^افزایش تعداد/ }).first());
    await expect(quantity).toHaveValue('۲');
  });

  test('the homepage details link opens the product without modifying the cart', async ({ page }) => {
    const product = 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰';
    await page.goto('/');
    const details = page.locator('[data-shop-list^="home-category-"]').getByRole('link', { name: `دیدن محصول: ${product}`, exact: true }).first();
    await expect(page.getByRole('link', { name: 'سبد خرید، ۰ کالا', exact: true })).toBeVisible();
    await tap(details);
    await expect(page).toHaveURL(/\/products\/ronix-2210-hammer-drill$/);
    await expect(page.getByRole('heading', { name: product, level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'سبد خرید، ۰ کالا', exact: true })).toBeAttached();
  });

  test('homepage categories and products come from the same catalog fixture API', async ({ page }) => {
    const network = createExternalRequestsTracker(page);

    await page.goto('/');

    await expect(page.locator('section#categories').getByRole('link')).toHaveCount(6);
    const categoryCarousels = page.locator('section[aria-labelledby^="home-category-"]');
    await expect(categoryCarousels.first().getByRole('link', { name: 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰', exact: true })).toBeVisible();
    const items = categoryCarousels.first().getByRole('listitem');
    const endLink = items.last().getByRole('link', { name: /^مشاهده همهٔ / });
    await expect(endLink).toHaveAttribute('href', /\/categories\//);
    const productCount = await items.filter({ has: page.locator('a[href^="/products/"]') }).count();
    await expect(items).toHaveCount(productCount + 1);
    expect(productCount).toBeGreaterThan(0);
    expect(productCount).toBeLessThanOrEqual(8);

    expect(await categoryCarousels.count()).toBeLessThanOrEqual(3);
    const title = await categoryCarousels.first().getByRole('heading', { level: 2 }).innerText();
    const viewAll = categoryCarousels.first().getByRole('link', { name: `مشاهده همهٔ ${title}`, exact: true });
    await expect(viewAll).toHaveCount(2);
    const destination = await endLink.getAttribute('href');
    for (const link of await viewAll.all()) await expect(link).toHaveAttribute('href', destination!);

    await network.assertNone();
  });

  test('homepage product details action stays legible in category and offer cards', async ({ page }) => {
    await page.goto('/');
    const cards = page.locator('[data-shop-list^="home-category-"] article.home-product-card');
    await expect(cards.first()).toBeVisible();
    const contrast = (foreground: string, background: string) => {
      const luminance = (value: string) => (value.match(/[0-9.]+/g) ?? []).slice(0, 3).map(Number).map(channel => {
        const srgb = channel / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
      const [a, b] = [luminance(foreground), luminance(background)].sort((x, y) => y - x);
      return (a! + 0.05) / (b! + 0.05);
    };
    for (const selector of ['[data-shop-list^="home-category-"]', '[data-shop-list="home-offers"]']) {
      const shelf = page.locator(selector).first();
      // A verified offer is optional, but every rendered shelf must have a details link.
      if (selector === '[data-shop-list="home-offers"]' && !(await shelf.count())) continue;
      const action = shelf.locator('article').first().locator('.home-product-card-details');
      await expect(action).toBeVisible();
      await action.scrollIntoViewIfNeeded();
      for (const state of isMobile(page) ? ['normal', 'focus'] : ['normal', 'focus', 'hover']) {
        if (state === 'normal') {
          // Scrolling to the next shelf can put its action under the previous hover pointer.
          await action.blur();
          if (!isMobile(page)) await page.mouse.move(0, 0);
          await expect.poll(() => action.evaluate(element => element.matches(':hover'))).toBe(false);
        }
        if (state === 'focus') {
          await action.focus();
          await expect(action).toBeFocused();
        }
        if (state === 'hover') {
          await action.blur();
          await action.hover();
        }
        await expect(action).toHaveCSS('color', 'rgb(0, 48, 112)');
        await expect(action).toHaveCSS('background-color', state === 'normal' ? 'rgb(255, 255, 255)' : 'rgb(232, 241, 255)');
        const styles = await action.evaluate(element => {
          const css = getComputedStyle(element);
          return { color: css.color, background: css.backgroundColor, border: css.borderTopColor };
        });
        expect(contrast(styles.color, styles.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(styles.border, styles.background)).toBeGreaterThanOrEqual(3);
        expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    }
    if (isMobile(page)) {
      const oldPrices = page.locator('article.home-product-card span.line-through:visible');
      expect(await oldPrices.count()).toBeGreaterThan(0);
      for (const oldPrice of await oldPrices.all()) {
        await expect(oldPrice).toHaveCSS('color', 'rgb(71, 85, 105)');
        const colors = await oldPrice.evaluate(element => ({
          foreground: getComputedStyle(element).color,
          background: getComputedStyle(element.closest('article')!).backgroundColor,
        }));
        expect(contrast(colors.foreground, colors.background)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('homepage product carousels remain operable in RTL on desktop and mobile', async ({ page }) => {
    await page.goto('/');
    const carousel = page.locator('section[aria-labelledby^="home-category-"]').first();
    const list = carousel.getByRole('list');
    await expect(list).toHaveAttribute('dir', 'rtl');
    const start = await list.evaluate(element => element.scrollLeft);
    if (isMobile(page)) {
      await list.focus();
      await page.keyboard.press('ArrowLeft');
    } else {
      await tap(carousel.getByRole('button', { name: /کالاهای بعدی/ }));
    }
    await expect.poll(() => list.evaluate(element => element.scrollLeft)).not.toBe(start);
    expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('desktop: search submits the query and renders its route', async ({ page }) => {
    test.skip(isMobile(page), 'desktop-only input');

    const network = createExternalRequestsTracker(page);

    await page.goto('/');

    const search = page.locator('header input#site-search-desktop');
    await expect(search).toBeVisible();

    await search.fill('دریل رونیکس');
    await expect(search).toHaveValue('دریل رونیکس');
    await search.press('Enter');

    await expect(page).toHaveURL(/\/search\?q=/);
    await expect(page.getByRole('heading', { name: /برای «دریل رونیکس»/ })).toBeVisible();
    await expect(page.getByText(/دریل چکشی ۱۳/)).toBeVisible();
    await expect(page.getByText(/ست دریل و/)).toBeVisible();

    await expect(page.getByRole('banner').getByRole('button', { name: 'پاک کردن جستجو' })).toBeVisible();
    await tap(page.getByRole('banner').getByRole('button', { name: 'پاک کردن جستجو' }));
    await expect(search).toHaveValue('');
    await expect(page.getByRole('banner').getByRole('button', { name: 'پاک کردن جستجو' })).toBeHidden();

    await network.assertNone();
  });

  test('search page updates the complete result list while typing', async ({ page }) => {
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'نام یا مدل کالا' });
    await input.fill('دریل');
    await expect(page.getByRole('heading', { name: 'برای «دریل»' })).toBeVisible();
    await expect(page.getByText(/دریل چکشی ۱۳/).first()).toBeVisible();
    await input.fill('دریل چکشی');
    await expect(page.getByRole('heading', { name: 'برای «دریل چکشی»' })).toBeVisible();
    await expect(page).toHaveURL(/q=%D8%AF%D8%B1%DB%8C%D9%84/);
  });

  test('homepage: visible mobile search works and the desktop header search is unchanged', async ({ page }) => {
    await page.goto('/');
    const homeSearch = page.locator('#site-search-home-mobile');
    if (isMobile(page)) {
      await expect(homeSearch).toBeVisible();
      await homeSearch.fill('دریل');
      await expect(page.getByRole('listbox', { name: 'پیشنهادهای کالا' })).toContainText('دریل');
      await homeSearch.press('Enter');
      await expect(page).toHaveURL(/\/search\?q=/);
      await expect(page.locator('#site-search-home-mobile')).toHaveCount(0);
    } else {
      await expect(homeSearch).not.toBeVisible();
      await expect(page.locator('header input#site-search-desktop')).toBeVisible();
    }
  });

  test('mobile: floating bottom navigation and search toggle work', async ({ page }) => {
    test.skip(!isMobile(page), 'mobile-only');

    const network = createExternalRequestsTracker(page);

    await page.goto('/');

    const navigation = page.getByRole('navigation', { name: 'ناوبری پایین', exact: true });
    await tap(navigation.getByRole('button', { name: 'فروشگاه' }));
    await expect(page).toHaveURL(/\/shop$/);
    const categories = navigation.getByRole('button', { name: /دسته‌بندی‌ها/ });
    await expect(categories).toBeVisible();
    // No phone is configured for this build, so the bottom nav must not offer a
    // contact affordance that would dial a number nobody has confirmed.
    await expect(page.getByRole('link', { name: 'تماس با فروشگاه' })).toHaveCount(0);

    await tap(categories);
    await expect(page).toHaveURL(/\/categories$/);
    await expect(page.getByRole('heading', { name: 'دسته‌بندی کالاها', level: 1 })).toBeVisible();
    await expect(categories).toHaveAttribute('aria-current', 'page');

    await tap(page.getByRole('button', { name: 'جستجو' }).first());
    await expect(page.locator('dialog#mobile-header-search')).toBeVisible();
    const mobileSearch = page.locator('input#site-search-mobile');
    await expect(mobileSearch).toBeFocused();
    await mobileSearch.fill('دریل');
    await expect(page.getByRole('listbox', { name: 'پیشنهادهای کالا' })).toContainText('دریل');

    await network.assertNone();
  });
});
