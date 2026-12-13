import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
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

type FixtureModel = {
  create(input: unknown): Promise<{ id: string }>;
  deleteMany(input: unknown): Promise<unknown>;
};
type FixtureDb = {
  product: FixtureModel;
  productVariant: FixtureModel;
  inventoryBalance: FixtureModel;
  $disconnect(): Promise<void>;
};

test('conditional free shipping notice fits product cards and disappears at expiry', async ({ page, request, isMobile }) => {
  const database = new URL(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV !== 'test' || !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.endsWith('_test')) {
    throw new Error('The promotion browser test requires an isolated loopback *_test database.');
  }

  // Public discovery deliberately hides the seeded demo catalog in NODE_ENV=test.
  // Use a fresh, sellable item in the real public catalog, not a mock catalog response.
  const require = createRequire(resolve(__dirname, '../../apps/api/package.json'));
  const { PrismaClient } = require('@prisma/client') as { PrismaClient: new () => FixtureDb };
  const prisma = new PrismaClient();
  let productId: string | undefined;
  let variantId: string | undefined;
  const slug = `shipping-card-e2e-${randomUUID()}`;
  const sku = slug.toUpperCase();
  try {
    productId = (await prisma.product.create({ data: { name: 'کالای آزمایشی ارسال رایگان', slug, status: 'ACTIVE' } })).id;
    variantId = (await prisma.productVariant.create({ data: {
      productId, sku, skuKey: sku, combinationSignature: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      salePrice: 200000n, status: 'ACTIVE', isActive: true,
    } })).id;
    await prisma.inventoryBalance.create({ data: {
      variantId, warehouseId: 'seed_demo_warehouse', locationId: 'seed_demo_location',
      onHand: 20, available: 20, reserved: 0,
    } });

    const api = process.env.API_E2E_URL ?? 'http://127.0.0.1:4000';
    const catalog = await request.get(`${api}/api/v1/catalog/products`, { params: { ids: productId } });
    expect(catalog.status(), 'The real API must expose the test product before opening the card').toBe(200);
    expect((await catalog.json()).data.items).toEqual([
      expect.objectContaining({ id: productId, stockStatus: 'IN_STOCK' }),
    ]);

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
    const [feed] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/promotions/public' && response.ok(), { timeout: 15_000 }),
      page.goto(`${origin}/catalog?ids=${encodeURIComponent(productId)}`),
    ]);
    expect((await feed.json()).data.items[0].id).toBe('test-card-shipping');
    const card = page.locator(`[data-shop-product="${productId}"]`);
    await expect(card).toBeVisible();
    const notice = card.locator('[data-shipping-campaign]');
    await expect(notice).toBeVisible();
    await expect(notice.getByText('ارسال رایگان به تهران و کرج')).toBeVisible();
    await expect(notice.getByText('خرید بالای ۲۰ میلیون تومان')).toBeVisible();
    expect(await notice.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await noOverflow(page);
    await page.clock.fastForward(121_000);
    await expect(page.locator('[data-shipping-campaign]')).toHaveCount(0);
    await expect(card).toBeVisible();
  } finally {
    try {
      if (variantId) {
        await prisma.inventoryBalance.deleteMany({ where: { variantId } });
        await prisma.productVariant.deleteMany({ where: { id: variantId } });
      }
      if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    } finally {
      await prisma.$disconnect();
    }
  }
});
