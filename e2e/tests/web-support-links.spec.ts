import { expect, test } from '@playwright/test';

const origin = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';

test('web: support aliases redirect to the existing canonical routes', async ({ request }) => {
  for (const [alias, destination] of [['/support', '/help'], ['/order-tracking', '/orders']]) {
    const response = await request.get(`${origin}${alias}`, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe(destination);
  }
});

test('web: support center links to existing contact, order and returns help', async ({ page }) => {
  const response = await page.goto(`${origin}/help`, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);
  const links = page.getByRole('navigation', { name: 'راه‌های پشتیبانی و پیگیری' });
  await expect(links.getByRole('link', { name: /تماس با پشتیبانی/ })).toHaveAttribute('href', '/contact');
  await expect(links.getByRole('link', { name: /پیگیری سفارش‌های من/ })).toHaveAttribute('href', '/orders');
  await expect(links.getByRole('link', { name: /راهنمای مرجوعی کالا/ })).toHaveAttribute('href', '/help/returns-support');
});
