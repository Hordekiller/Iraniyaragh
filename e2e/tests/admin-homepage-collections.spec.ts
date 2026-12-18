import { expect, test } from '@playwright/test';
import { signInDiAsAdmin } from './helpers';

test('staff configures, reloads, and clears an ordered homepage category carousel', async ({ page, baseURL }) => {
  // The public selector excludes seed_demo_category. Provision our own category
  // so this test also works alone, before any product journey, or on a fresh shard.
  for (const url of [baseURL!, process.env.API_E2E_URL ?? 'http://127.0.0.1:4000']) {
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(url).hostname);
  }
  await signInDiAsAdmin(page);
  const stamp = Date.now();
  const category = 'دستهٔ کاروسل E2E ' + stamp;
  await page.goto('/catalog/categories');
  await page.getByRole('button', { name: 'دسته‌بندی جدید', exact: true }).click();
  await page.locator('#category-name').fill(category);
  await page.locator('#category-slug').fill('e2e-carousel-' + stamp);
  await page.getByRole('button', { name: 'ساخت دسته‌بندی', exact: true }).click();
  await expect(page.getByRole('button', { name: 'افزودن زیرمجموعه ' + category })).toBeVisible();

  await page.goto('/settings/homepage');
  await expect(page.getByRole('heading', { name: 'چیدمان کاروسل صفحهٔ اصلی' })).toBeVisible();
  await expect(page.getByText(/لغوها و مرجوعی ثبت‌شده از رتبه کم می‌شوند/)).toBeVisible();
  await expect(page.getByText(/هنوز کاروسلی انتخاب نشده/)).toBeVisible();

  async function saveLayout() {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/v1/catalog/homepage-collections/admin') && response.request().method() === 'PUT'),
      page.getByRole('button', { name: 'ذخیرهٔ چیدمان' }).click(),
    ]);
    expect(response.status()).toBe(200);
    await expect(page.getByText('چیدمان صفحهٔ اصلی ذخیره شد.')).toBeVisible();
  }

  const add = page.getByRole('button', { name: 'افزودن دسته‌بندی' });
  await expect(add).toBeEnabled();
  await add.click();
  const selected = page.getByRole('combobox', { name: /دسته‌بندی/ });
  await selected.click();
  await page.getByRole('option', { name: category, exact: true }).click();
  await page.getByLabel('ترتیب نمایش').click();
  await page.getByRole('option', { name: 'پرفروش' }).click();
  await saveLayout();

  await page.reload();
  await expect(selected).toContainText(category);
  await expect(page.getByLabel('ترتیب نمایش')).toContainText('پرفروش');

  await page.getByRole('button', { name: 'حذف' }).click();
  await saveLayout();
  await page.reload();
  await expect(page.getByText(/هنوز کاروسلی انتخاب نشده/)).toBeVisible();
});
