import { expect, test } from '@playwright/test';
import { signInFixtureCustomer, tap } from './helpers';

// This browser case verifies the actual fixture storefront's presentation and
// retry handling. Only the isolated browser's network responses are stubbed.
// Real pricing/stock/authorization are covered by API/isolated PostgreSQL tests.
test('review an eligible fixture bundle and retry the same request after a lost response', async ({ page }) => {
  const money = (amount: string) => ({ amount, currency: 'IRR' });
  const offer = { promotionId: 'bundle-browser-fixture', promotionVersion: 2, name: 'بستهٔ آزمون مرورگر',
    components: [{ variantId: 'fixture-a', sku: 'SKU-A', title: 'کالای آزمایشی الف', quantity: 1 },
      { variantId: 'fixture-b', sku: 'SKU-B', title: 'کالای آزمایشی ب', quantity: 1 }] };
  const preview = {
    promotionId: offer.promotionId, promotionVersion: 2, cartVersion: 0, previewKey: 'a'.repeat(64),
    lines: offer.components.map(component => ({ ...component, addQuantity: 1, available: 5,
      unitPrice: money('20000'), lineTotal: money('20000') })),
    itemSubtotal: money('40000'), previousPayable: money('0'), addedBundleDiscount: money('10000'),
    promotion: { couponCode: null, couponError: null, applied: [], itemDiscount: money('10000'), payable: money('30000') },
  };
  const attempts: { key: string; body: unknown }[] = [];
  await page.route('**/api/v1/cart/public-bundles', route => route.fulfill({ json: { data: { items: [offer] } } }));
  await page.route('**/api/v1/cart/public-bundle/preview', async route => {
    expect(route.request().postDataJSON()).toEqual({ promotionId: offer.promotionId, expectedVersion: 2 });
    await route.fulfill({ json: { data: preview } });
  });
  await page.route('**/api/v1/cart/public-bundle', async route => {
    const headers = route.request().headers();
    attempts.push({ key: headers['idempotency-key'], body: route.request().postDataJSON() });
    if (attempts.length === 1) await route.abort('failed');
    else await route.fulfill({ json: { data: { cart: { id: 'fixture-cart' } } } });
  });
  await signInFixtureCustomer(page);
  await tap(page.getByRole('link', { name: /سبد خرید،/ }).first());
  const panel = page.getByRole('region', { name: 'بسته‌های خرید پیشنهادی' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('مبلغ نهایی کالاهای سبد (بدون ارسال)')).toHaveCount(0);
  await tap(panel.getByRole('button', { name: /بررسی قیمت و موجودی بستهٔ بستهٔ آزمون مرورگر/ }));
  await expect(panel.getByText('مبلغ نهایی کالاهای سبد (بدون ارسال)')).toBeVisible();
  await expect(panel.getByText('۳٬۰۰۰ تومان', { exact: true })).toBeVisible();
  await tap(panel.getByRole('button', { name: 'افزودن همهٔ اقلام بسته به سبد' }));
  await expect(panel.getByRole('alert')).toContainText('تأیید نشده است');
  await tap(panel.getByRole('button', { name: 'ارسال دوباره همان درخواست' }));
  await expect(panel.getByRole('status')).toContainText('همهٔ اقلام بسته به سبد شما اضافه شدند');
  expect(attempts).toHaveLength(2);
  expect(attempts[0].key).toMatch(/^bundle-/);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(attempts[0].body).toEqual({ promotionId: offer.promotionId, expectedVersion: 2, previewKey: preview.previewKey });
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('an empty fixture offer list leaves ordinary cart usable and hides the bundle CTA', async ({ page }) => {
  await page.route('**/api/v1/cart/public-bundles', route => route.fulfill({ json: { data: { items: [] } } }));
  await signInFixtureCustomer(page);
  const listed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/cart/public-bundles' && response.ok());
  await tap(page.getByRole('link', { name: /سبد خرید،/ }).first());
  await listed;
  await expect(page.getByRole('region', { name: 'بسته‌های خرید پیشنهادی' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /سبد خرید/ }).first()).toBeVisible();
});
