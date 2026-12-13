import { expect, test, type Page } from '@playwright/test';
import { signInFixtureCustomer, tap } from './helpers';

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile 375', width: 375, height: 812 },
  { name: 'large mobile 430', width: 430, height: 932 },
];

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const viewport of viewports) {
  test(`coupon box in the cart is RTL, accessible and truthful at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signInFixtureCustomer(page);
    await tap(page.getByRole('link', { name: /دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰/ }).first());
    await tap(page.getByRole('button', { name: 'افزودن به سبد خرید' }));
    await expect(page.getByText('به سبد خرید افزوده شد')).toBeVisible();
    await tap(page.getByRole('link', { name: /سبد خرید،/ }).first());
    await expect(page.getByRole('heading', { name: 'سبد خرید' })).toBeVisible();
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl');

    const input = page.getByRole('textbox', { name: /کد تخفیف/ });
    await expect(input).toBeVisible();
    await input.fill('SAVE10');
    await tap(page.getByRole('button', { name: /اعمال/ }));
    // The offline fixture backend has no promotion engine: it must refuse, never fake a discount.
    await expect(page.getByRole('alert').or(page.getByText(/تأیید نشد|معتبر نیست|پشتیبانی/)).first()).toBeVisible();
    await expect(page.getByText(/تخفیف کد/)).toHaveCount(0);
    await noOverflow(page);
  });
}

test('conditional free shipping notice fits product cards and disappears at expiry', async ({ page, isMobile }) => {
  const origin = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';
  await page.setViewportSize(isMobile ? { width: 360, height: 800 } : { width: 1440, height: 900 });
  const now = new Date();
  const endsAt = new Date(now.getTime() + 120_000).toISOString();
  await page.clock.install({ time: now });
  await page.route('**/api/v1/promotions/public', async route => {
    await route.fulfill({ headers: { 'access-control-allow-origin': new URL(origin).origin }, json: { data: { items: [{
      id: 'test-card-shipping', name: 'Free shipping fixture', kind: 'FREE_SHIPPING',
      badgeText: null, percentBp: null, amount: null, startsAt: null, endsAt, scheduled: false,
      scope: { all: true, exceptProductIds: [] },
      shippingNotice: { cities: ['تهران', 'کرج'], minimumOrder: { amount: '200000001', currency: 'IRR' } },
    }] } } });
  });
  // Use the explicitly seeded product on a server-rendered listing. The shop
  // landing defers carousels until scrolling and may have no configured sections.
  const feed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/promotions/public' && response.ok());
  await page.goto(`${origin}/catalog?ids=seed_demo_product_1`);
  const card = page.locator('[data-shop-product="seed_demo_product_1"]');
  await expect(card).toBeVisible();
  expect((await (await feed).json()).data.items[0].id).toBe('test-card-shipping');
  const notice = card.locator('[data-shipping-campaign]');
  await expect(notice).toBeVisible();
  await expect(notice.getByText('ارسال رایگان به تهران و کرج')).toBeVisible();
  await expect(notice.getByText('خرید بالای ۲۰ میلیون تومان')).toBeVisible();
  expect(await notice.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await noOverflow(page);
  await page.clock.fastForward(121_000);
  await expect(page.locator('[data-shipping-campaign]')).toHaveCount(0);
});
