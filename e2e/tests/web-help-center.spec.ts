import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/catalog/storefront-helper', route =>
    route.fulfill({ json: { data: { enabled: true } } }),
  );
});

test('searches written help and follows a section link on the selected topic', async ({ page }) => {
  await page.goto('/help');
  await expect(page.getByRole('button', { name: 'راهنمای این صفحه' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'جست‌وجو در راهنما' }).fill('كد معرف');
  const topics = page.getByRole('navigation', { name: 'موضوع‌های راهنما' });
  await topics.getByRole('link', { name: /باشگاه مشتریان/ }).click();
  await expect(page).toHaveURL(/\/help\/loyalty-discounts$/);
  await page.getByRole('link', { name: 'امتیاز و معرفی دوستان' }).click();
  await expect(page.getByRole('heading', { name: 'امتیاز و معرفی دوستان' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('checkout tour remains available in shop mode and releases the page helper on close', async ({ page }) => {
  await page.goto('/help/checkout');
  await page.getByRole('button', { name: /نمایش روی صفحه/ }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  const tour = page.getByRole('region', { name: 'راهنمای تعاملی' });
  await expect(tour).toBeVisible();
  await tour.getByRole('button', { name: 'بعدی' }).click();
  await expect(tour.getByRole('heading', { name: 'نام تحویل‌گیرنده' })).toBeVisible();
  await page.reload();
  await expect(tour.getByRole('heading', { name: 'نام تحویل‌گیرنده' })).toBeVisible();
  await tour.getByRole('button', { name: 'بستن راهنما' }).click();
  await page.getByRole('button', { name: 'راهنمای این صفحه' }).click();
  await expect(page.getByRole('region', { name: 'راهنمای این صفحه' })).toBeVisible();
});

test('login tour yields to the dialog and presents guidance inside it', async ({ page }) => {
  await page.goto('/help/login');
  await page.getByRole('button', { name: /نمایش روی صفحه/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();
  await page.getByRole('button', { name: 'ورود به حساب کاربری', exact: true }).click();
  const login = page.getByRole('dialog', { name: 'ورود با شماره موبایل' });
  await expect(login.getByText(/نیازی به ثبت‌نام جداگانه نیست/)).toBeVisible();
  await expect(login.getByRole('textbox', { name: 'شماره موبایل' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'راهنمای تعاملی' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'راهنمای تعاملی' })).toBeVisible();
});
