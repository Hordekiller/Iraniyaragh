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
    await route.fulfill({ json: { data: { items: [{
      id: 'test-card-shipping', name: 'Free shipping fixture', kind: 'FREE_SHIPPING',
      badgeText: null, percentBp: null, amount: null, startsAt: null, endsAt, scheduled: false,
      scope: { all: true, exceptProductIds: [] },
      shippingNotice: { cities: ['تهران', 'کرج'], minimumOrder: { amount: '200000001', currency: 'IRR' } },
    }] } } });
  });
  await page.goto(`${origin}/shop`);
  const notice = page.locator('[data-shop-product] [data-shipping-campaign]').first();
  await expect(notice).toBeVisible();
  await expect(notice.getByText('ارسال رایگان به تهران و کرج')).toBeVisible();
  await expect(notice.getByText('خرید بالای ۲۰ میلیون تومان')).toBeVisible();
  expect(await notice.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await noOverflow(page);
  await page.clock.fastForward(121_000);
  await expect(page.locator('[data-shipping-campaign]')).toHaveCount(0);
});
