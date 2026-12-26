import { expect, test } from '@playwright/test';
import { signInFixtureCustomer, tap } from './helpers';

test('customer sees the exact capped points offer on the authenticated cart', async ({ page }) => {
  await page.route('**/api/v1/loyalty/me/redemption', route => route.fulfill({ json: { data: { options: [
    { key: 'a'.repeat(64), percent: 10, points: '12', discountIrr: '9000', payableIrr: '91005', version: 2 },
  ] } } }));
  await signInFixtureCustomer(page);
  await tap(page.getByRole('link', { name: /سبد خرید،/ }).first());
  const panel = page.getByRole('group', { name: 'تخفیف با امتیاز' });
  await expect(panel.getByText(/۱۰٪ با ۱۲ امتیاز.*۹۰۰۰ ریال/)).toBeVisible();
  await expect(panel.getByRole('radio')).toHaveCount(0);
});
