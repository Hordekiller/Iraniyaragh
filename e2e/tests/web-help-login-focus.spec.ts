import { expect, test } from '@playwright/test';

test('Login owns focus while page help is open and returns to the opener', async ({ page }, testInfo) => {
  await page.route('**/api/v1/catalog/storefront-helper', route =>
    route.fulfill({ json: { data: { enabled: true } } }),
  );
  await page.goto('/compare');
  const helpButton = page.getByRole('button', { name: 'راهنمای این صفحه', exact: true });
  const help = page.getByRole('region', { name: 'راهنمای این صفحه', exact: true });
  await helpButton.click();
  await expect(help).toBeVisible();
  const compact = testInfo.project.name === 'web-mobile';
  if (compact) await help.getByRole('button', { name: 'کوچک کردن راهنما' }).click();

  const opener = page.getByRole('button', { name: 'ورود به حساب کاربری', exact: true });
  await opener.click();
  const login = page.getByRole('dialog', { name: 'ورود با شماره موبایل', exact: true });
  await expect(login.getByRole('textbox', { name: 'شماره موبایل' })).toBeFocused();
  await expect(help).toHaveCount(0);
  await expect(helpButton).toHaveCount(0);
  await expect(page.getByTestId('helper-spotlight')).toHaveCount(0);

  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expect(login.locator(':focus')).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(login).toHaveCount(0);
  await expect(help).toBeVisible();
  if (compact) await expect(page.getByTestId('helper-compact')).toBeVisible();
  await expect(opener).toBeFocused();

  await help.getByRole('button', { name: 'بستن راهنما', exact: true }).click();
  await expect(helpButton).toBeFocused();
});
