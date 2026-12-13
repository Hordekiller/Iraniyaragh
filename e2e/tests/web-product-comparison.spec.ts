import { expect, test } from '@playwright/test';

const drill = 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰';
const grinder = 'مینی فرز ۱۱۵ میلی‌متر بوش GWS 750';

test('restores the comparison list and compares from the catalog without covering navigation', async ({ page }) => {
  await page.goto('/categories/power-tools', { waitUntil: 'domcontentloaded' });
  const tray = page.getByRole('region', { name: 'کالاهای انتخاب‌شده برای مقایسه' });
  await expect(tray).toHaveCount(0);

  await page.getByRole('button', { name: `افزودن به مقایسه، ${drill}` }).click();
  await expect(tray.getByRole('button', { name: 'مقایسه', exact: true })).toBeDisabled();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tray.locator('li img')).toHaveCount(1);

  await page.getByRole('button', { name: `افزودن به مقایسه، ${grinder}` }).click();
  await expect(tray.locator('li img')).toHaveCount(2);
  await tray.getByRole('link', { name: 'فهرست مقایسه (۲)' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute('content', /noindex/);
  await page.getByRole('link', { name: 'فقط تفاوت‌ها' }).click();
  await expect(page.getByRole('link', { name: 'نمایش همه مشخصات' })).toBeVisible();

  await page.goto('/products/ronix-2210-hammer-drill', { waitUntil: 'domcontentloaded' });
  await expect(tray).toBeVisible();
  const trayBox = await tray.boundingBox();
  const dockBox = await page.locator('#product-purchase').boundingBox();
  expect(trayBox!.y + trayBox!.height).toBeLessThan(dockBox!.y);
  await tray.getByRole('button', { name: 'پاک کردن فهرست مقایسه' }).click();
  await expect(tray).toHaveCount(0);
});

test('quick purchase adds the only sellable SKU from a catalog card', async ({ page }) => {
  await page.goto('/categories/power-tools', { waitUntil: 'domcontentloaded' });
  const action = page.getByRole('button', { name: `خرید سریع ${drill}` });
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page.getByRole('status').filter({ hasText: 'به سبد خرید افزوده شد' })).toBeVisible();

  await page.getByRole('link', { name: 'سبد خرید، ۱ کالا', exact: true }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByText(drill)).toBeVisible();
});
