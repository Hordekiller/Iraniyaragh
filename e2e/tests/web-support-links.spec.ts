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

test('web: an open support panel keeps its contact paths when availability fails', async ({ page }) => {
  const contactsPath = '/api/v1/catalog/storefront-contacts';
  const customerChatPath = '/api/v1/customers/me/support-chat';
  let failAvailability = false;
  const chatRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === customerChatPath) chatRequests.push(request.method());
  });
  await page.route(`**${contactsPath}`, route => failAvailability
    ? route.fulfill({ status: 503, json: {} })
    : route.fulfill({ json: { data: {
        supportChatAvailable: true,
        links: [{ id: 'fixture-phone', channel: 'phone', label: 'تلفن آزمایشی', value: '0000000000' }],
      } } }));
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === contactsPath && response.ok()),
    page.goto(`${origin}/help`, { waitUntil: 'domcontentloaded' }),
  ]);

  const button = page.getByRole('button', { name: 'راه‌های ارتباط با فروشگاه' });
  await button.click();
  const panel = page.getByRole('region', { name: 'پشتیبانی ایرانی یراق' });
  await panel.getByRole('button', { name: 'شروع گفت‌وگو' }).click();
  await expect(panel.getByText('برای گفت‌وگو وارد حساب شوید')).toBeVisible();

  failAvailability = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel.getByRole('status')).toHaveText('بررسی دسترسی به گفت‌وگو ممکن نشد.');
  await expect(panel.getByText('برای گفت‌وگو وارد حساب شوید')).toHaveCount(0);
  await panel.getByRole('button', { name: 'خانه' }).click();
  await expect(panel.getByRole('link', { name: 'تلفن آزمایشی' })).toHaveAttribute('href', 'tel:0000000000');
  await expect(panel.getByRole('link', { name: 'تماس با فروشگاه' })).toHaveAttribute('href', '/contact');
  expect(chatRequests).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});
