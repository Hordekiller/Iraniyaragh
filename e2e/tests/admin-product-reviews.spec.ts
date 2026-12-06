import { expect, test, type Response } from '@playwright/test';
import { adminSidebar, isMobile, signInDiAsAdmin, tap } from './helpers';
import { withReviewProductFixture } from './review-product-fixture';

type PublicReview = { id: string; rating: number; verifiedPurchase: boolean };
type ReviewListResponse = { data: { items: PublicReview[]; summary: { count: number; average: number | null } } };
type CreatedReviewResponse = { data: { review: { id: string; rating: number; status: string; verifiedPurchase: boolean; orderId: string | null } } };

const realStorefront = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';
const api = process.env.API_E2E_URL ?? 'http://127.0.0.1:4000';
const command = (response: Response, path: string) => response.request().method() === 'POST'
  && new URL(response.url()).pathname === `/api/v1/reviews/admin${path}`;

test('staff publishes and hides decimal feedback consistently across the product page, API and JSON-LD', async ({ page, context, request }) => {
  await withReviewProductFixture(async ({ slug, sku }) => {
    await signInDiAsAdmin(page);
    if (isMobile(page)) await tap(page.getByRole('button', { name: 'باز کردن منو' }));
    await tap(adminSidebar(page).getByRole('link', { name: 'نظرات مشتریان' }));
    await tap(page.getByRole('button', { name: 'ثبت نظر مشتری' }));
    const dialog = page.getByRole('dialog', { name: 'ثبت نظر مشتری' });
    await dialog.getByRole('combobox', { name: 'کالا' }).fill(sku);
    await tap(page.getByRole('option', { name: new RegExp(sku, 'u') }));
    const author = 'مشتری آزمایشی';
    const body = `بازخورد نمونه برای آزمون ثبت و انتشار کالا ${Date.now().toString(36)}`;
    await dialog.getByLabel('نام نمایشی مشتری').fill(author);
    await dialog.getByLabel('امتیاز از ۱ تا ۵').fill('۴٫۸');
    await dialog.getByLabel('متن نظر').fill(body);
    await expect(dialog.getByRole('region', { name: 'پیش‌نمایش نظر' })).toContainText(body);
    const created = page.waitForResponse(response => command(response, ''));
    await tap(dialog.getByRole('button', { name: 'ذخیرهٔ پیش‌نویس' }));
    const response = await created;
    expect(response.status()).toBe(201);
    const { data: { review } } = await response.json() as CreatedReviewResponse;
    expect(review).toMatchObject({ rating: 4.8, status: 'DRAFT', verifiedPurchase: false, orderId: null });

    const readPublic = async () => {
      const result = await request.get(`${api}/api/v1/reviews/products/${slug}`);
      expect(result.ok()).toBe(true);
      expect(result.headers()['cache-control']).toBe('no-store');
      return ((await result.json()) as ReviewListResponse).data;
    };
    expect((await readPublic()).items.some(item => item.id === review.id)).toBe(false);

    const card = page.getByText(body, { exact: true }).locator('..');
    await tap(card.getByRole('button', { name: 'تأیید و انتشار' }));
    const approved = page.waitForResponse(result => command(result, `/${review.id}/moderate`));
    await tap(page.getByRole('dialog').getByRole('button', { name: 'ثبت', exact: true }));
    expect((await approved).status()).toBe(201);
    const published = await readPublic();
    const item = published.items.find(row => row.id === review.id);
    expect(item).toEqual({
      id: review.id, authorName: author, body, rating: 4.8, verifiedPurchase: false, title: null,
      publishedAt: expect.any(String), staffReply: null, staffRepliedAt: null,
    });
    expect(published.summary).toMatchObject({ average: 4.8, count: 1 });

    const productUrl = `${realStorefront}/products/${slug}`;
    const storefront = await context.newPage();
    const productDocument = await storefront.goto(productUrl);
    expect(productDocument?.status()).toBe(200);
    expect(await productDocument?.text()).toContain(body);
    const publicReview = storefront.locator('#reviews li').filter({ hasText: body });
    await expect(publicReview).toContainText('۴.۸ از ۵');
    await expect(publicReview.locator('svg[style]').last()).toHaveAttribute('style', /20%/u);
    await expect(publicReview).not.toContainText(/خریدار این کالا|حضوری|ثبت مدیریت/u);
    const readProductSchema = () => storefront.locator('script[type="application/ld+json"]').evaluateAll(scripts =>
      scripts.flatMap(script => JSON.parse(script.textContent ?? '{}')).find(schema => schema['@type'] === 'Product'));
    expect(await readProductSchema()).toMatchObject({
      aggregateRating: { ratingValue: 4.8, ratingCount: 1, reviewCount: 1 },
      review: [{ reviewBody: body, reviewRating: { ratingValue: 4.8 } }],
    });

    await tap(card.getByRole('button', { name: 'پنهان‌کردن' }));
    await page.getByRole('dialog').getByLabel(/دلیل/u).fill('پایان آزمون مرورگر');
    const hidden = page.waitForResponse(result => command(result, `/${review.id}/moderate`));
    await tap(page.getByRole('dialog').getByRole('button', { name: 'ثبت', exact: true }));
    expect((await hidden).status()).toBe(201);
    expect((await readPublic()).summary.count).toBe(0);
    await storefront.reload();
    await expect(storefront.getByText(body, { exact: true })).toHaveCount(0);
    const hiddenSchema = await readProductSchema();
    expect(hiddenSchema).toMatchObject({ '@type': 'Product' });
    expect(hiddenSchema).not.toHaveProperty('aggregateRating');
  });
});
