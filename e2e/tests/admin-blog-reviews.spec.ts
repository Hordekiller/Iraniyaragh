import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { generate } from 'otplib';
import { ageTestSession } from './age-test-session';
import { staffCredentials } from './staff-auth';
import { waitForFreshTotpStep } from './totp-step';
import type { Page, Response } from '@playwright/test';
import { adminSidebar, isMobile, signInDiAsAdmin, tap } from './helpers';

/**
 * Real-browser regression for three operator-reported Admin failures, against
 * the real API and database with no mocked response:
 *
 * - «فهرست دریافت نشد» on the reviews page: its default list request was
 *   rejected with 400 by the compiled API (an absent optional rating became NaN).
 * - «راه‌اندازی ویرایشگر ناموفق بود» on every article page: the packaged Jodit
 *   aborted when the article editor passed no placeholder.
 * - «درخواست تأیید نشد … مقاله ذخیره‌شده فرض نشود» shown on load, before any save.
 *
 * Unit tests could not see the first one (the test transpiler emits different
 * class fields than the production build) and mocked the editor for the others,
 * so the assembled page is asserted here.
 */
const LIST_FAILED = /فهرست دریافت نشد/u;
const EDITOR_FAILED = /راه‌اندازی ویرایشگر ناموفق/u;
const UNCONFIRMED = /درخواست تأیید نشد/u;

async function openFromSidebar(page: Page, label: string, url: RegExp): Promise<void> {
  if (isMobile(page)) await tap(page.getByRole('button', { name: 'باز کردن منو' }));
  await tap(adminSidebar(page).getByRole('link', { name: label }));
  await expect(page).toHaveURL(url);
}

const isApi = (response: Response, path: string, method = 'GET'): boolean =>
  response.url().includes(`/api/v1${path}`) && response.request().method() === method;
const isApiExact = (response: Response, path: string, method = 'GET'): boolean =>
  new URL(response.url()).pathname === `/api/v1${path}` && response.request().method() === method;

async function signInAndAgeSession(page: Page): Promise<void> {
  const login = page.waitForResponse(response => isApiExact(response, '/auth/staff/totp/verify', 'POST') && response.ok());
  await signInDiAsAdmin(page);
  const { data: { principal } } = await (await login).json() as { data: { principal: { sessionId: string } } };
  await ageTestSession(principal.sessionId);
  const restored = page.waitForResponse(response => isApiExact(response, '/auth/me'));
  await page.reload();
  expect((await restored).status()).toBe(200);
}

test('staff opens the review list, writes an article in the real editor, saves it and reads it back', async ({ page }) => {
  await signInAndAgeSession(page);

  // ── Reviews: the default "pending" list is accepted by the real API ────────
  const reviewList = page.waitForResponse(response => isApi(response, '/reviews/admin?'));
  await openFromSidebar(page, 'نظرات مشتریان', /\/reviews$/);
  const reviews = await reviewList;
  expect(new URL(reviews.url()).searchParams.get('status')).toBe('PENDING');
  expect(new URL(reviews.url()).searchParams.has('rating'), 'the default request carries no rating filter').toBe(false);
  expect(reviews.status(), 'the unfiltered review list must not be rejected').toBe(200);
  await expect(page.getByRole('heading', { name: 'نظرات مشتریان', level: 1 })).toBeVisible();
  await expect(page.getByText('نظر بررسی‌نشده‌ای وجود ندارد.')).toBeVisible();
  await expect(page.getByText(LIST_FAILED)).toHaveCount(0);

  // A supplied rating filter still reaches the API as a number and is accepted.
  const rated = page.waitForResponse(response => isApi(response, '/reviews/admin?') && response.url().includes('rating=5'));
  await tap(page.getByRole('combobox', { name: 'امتیاز' }));
  await tap(page.getByRole('option', { name: '۵', exact: true }));
  expect((await rated).status()).toBe(200);
  await expect(page.getByText(LIST_FAILED)).toHaveCount(0);

  // ── Blog: empty list, then the article editor starts without any error ─────
  const postList = page.waitForResponse(response => isApi(response, '/blog/admin/posts?'));
  await openFromSidebar(page, 'مقالات وبلاگ', /\/blog$/);
  expect((await postList).status()).toBe(200);
  await expect(page.getByText(LIST_FAILED)).toHaveCount(0);

  await tap(page.getByRole('link', { name: 'مقالهٔ جدید' }));
  await expect(page).toHaveURL(/\/blog\/new$/);
  const editor = page.locator('[data-rich-text-editor]');
  await expect(editor).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect(page.getByText(EDITOR_FAILED)).toHaveCount(0);
  await expect(page.getByText(UNCONFIRMED), 'no save was attempted, so nothing may be reported unconfirmed').toHaveCount(0);
  await expect(page.locator('.MuiAlert-colorError')).toHaveCount(0);

  // ── Write a Persian article, including a source-mode round trip ───────────
  const suffix = Date.now().toString(36);
  const title = `راهنمای آزمون ویرایشگر ${suffix}`;
  const excerpt = 'این خلاصهٔ پاسخ‌محور برای آزمون ذخیره و بازخوانی مقاله در مرورگر واقعی نوشته شده است.';
  const paragraph = 'انتخاب لولای مناسب به وزن و ضخامت درب بستگی دارد.';
  await page.getByRole('textbox', { name: 'عنوان', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'خلاصهٔ پاسخ‌محور', exact: true }).fill(excerpt);

  const wysiwyg = editor.locator('.jodit-wysiwyg');
  await wysiwyg.click();
  await page.keyboard.type(paragraph);
  await expect(wysiwyg).toContainText(paragraph);

  // Source mode shows the same HTML and accepts a pasted block unchanged.
  const sourceButton = editor.locator('.jodit-toolbar-button_source button');
  await tap(sourceButton);
  const source = editor.locator('textarea.jodit-source__mirror');
  await expect(source).toBeVisible();
  await expect(source).toHaveValue(new RegExp(paragraph, 'u'));
  const html = `<p>${paragraph}</p><h2>نکات نصب</h2><table><tbody><tr><td>وزن درب</td><td>۴۰ کیلوگرم</td></tr></tbody></table>`;
  await source.fill(html);
  await tap(sourceButton);
  await expect(wysiwyg.locator('h2')).toHaveText('نکات نصب');
  await expect(wysiwyg.locator('table td')).toHaveCount(2);

  // ── Save: confirmed by the server, then read back independently ───────────
  const created = page.waitForResponse(response => isApiExact(response, '/blog/admin/posts', 'POST'));
  await tap(page.getByRole('button', { name: 'ایجاد پیش‌نویس' }));
  const createResponse = await created;
  expect(createResponse.status(), 'the article draft must be created').toBeLessThan(300);
  expect(createResponse.request().headers()['idempotency-key']).toMatch(/^blog-/u);
  const createdPost = ((await createResponse.json()) as { data: { post: { id: string; version: number; bodyHtml: string } } }).data.post;
  await expect(page).toHaveURL(new RegExp(`/blog/${createdPost.id}$`, 'u'));
  await expect(page.getByText(UNCONFIRMED)).toHaveCount(0);

  // A full reload restores the session and reads the article from the server.
  // The article route that replaced /blog/new reads the article itself. Let that read finish first:
  // a response captured before the reload loses its body once the page navigates.
  await expect(editor).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect(page.getByRole('textbox', { name: 'عنوان', exact: true })).toHaveValue(title);
  await page.waitForLoadState('networkidle');
  type StoredPost = { title: string; excerpt: string; bodyHtml: string; status: string };
  let stored: StoredPost | null = null;
  const reread = page.waitForResponse(async response => {
    if (!isApiExact(response, `/blog/admin/posts/${createdPost.id}`)) return false;
    // Read the body while its request is still the current document's.
    stored = await response.json().then((body: { data: { post: StoredPost } }) => body.data.post, () => null);
    return stored !== null;
  });
  await page.reload();
  await reread;
  if (stored === null) throw new Error('The reloaded article page did not read the article from the server.');
  stored = stored as StoredPost;
  expect(stored.title).toBe(title);
  expect(stored.excerpt).toBe(excerpt);
  expect(stored.status).toBe('DRAFT');
  expect(stored.bodyHtml).toBe(createdPost.bodyHtml);
  expect(stored.bodyHtml).toContain(paragraph);
  expect(stored.bodyHtml).toContain('<h2>نکات نصب</h2>');
  expect(stored.bodyHtml).toContain('<td>۴۰ کیلوگرم</td>');

  // The reopened editor shows the persisted article and still has no error.
  await expect(editor).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await expect(page.getByRole('textbox', { name: 'عنوان', exact: true })).toHaveValue(title);
  await expect(editor.locator('.jodit-wysiwyg h2')).toHaveText('نکات نصب');
  await expect(page.getByText(EDITOR_FAILED)).toHaveCount(0);
  await expect(page.getByText(UNCONFIRMED)).toHaveCount(0);

  // ── Edit and save again; the list then shows exactly one such article ─────
  const editedTitle = `${title} ویرایش`;
  await page.getByRole('textbox', { name: 'عنوان', exact: true }).fill(editedTitle);
  const updated = page.waitForResponse(response => isApiExact(response, `/blog/admin/posts/${createdPost.id}`, 'PUT'));
  await tap(page.getByRole('button', { name: 'ذخیرهٔ تغییرات' }));
  expect((await updated).status()).toBeLessThan(300);
  await expect(page.getByRole('status').filter({ hasText: 'ذخیره انجام شد.' })).toBeVisible();

  // A status change is a separate command with its own key; it must reach the server too.
  const submitted = page.waitForResponse(response => isApiExact(response, `/blog/admin/posts/${createdPost.id}/transition`, 'POST'));
  await tap(page.getByRole('button', { name: 'ارسال برای بازبینی' }));
  const submitResponse = await submitted;
  expect(submitResponse.request().headers()['idempotency-key']).toMatch(/^blog-submit-/u);
  expect(submitResponse.status()).toBeLessThan(300);
  await expect(page.getByRole('status').filter({ hasText: 'ارسال برای بازبینی انجام شد.' })).toBeVisible();
  await expect(page.getByText(UNCONFIRMED)).toHaveCount(0);

  const listed = page.waitForResponse(response => isApi(response, '/blog/admin/posts?'));
  await openFromSidebar(page, 'مقالات وبلاگ', /\/blog$/);
  expect((await listed).status()).toBe(200);
  await page.getByRole('textbox', { name: 'جستجوی عنوان یا نشانی' }).fill(suffix);
  await expect(page.getByRole('link', { name: editedTitle })).toHaveCount(1);
  await expect(page.getByRole('row', { name: new RegExp(suffix, 'u') })).toContainText('در انتظار بازبینی');
  await expect(page.getByText(LIST_FAILED)).toHaveCount(0);
});

test('uploads blog cover and body images and exposes the article on the homepage only while published', async ({ page, request }) => {
  test.setTimeout(240_000);
  await signInAndAgeSession(page);
  await openFromSidebar(page, 'مقالات وبلاگ', /\/blog$/);
  await tap(page.getByRole('link', { name: 'مقالهٔ جدید' }));
  const editor = page.locator('[data-rich-text-editor]');
  await expect(editor).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });

  const title = `راهنمای آزمایشی تصاویر ${Date.now().toString(36)}`;
  const coverAlt = 'کاور آزمایشی انتخاب لولا';
  const inlineAlt = 'تصویر آزمایشی در متن';
  await page.getByRole('textbox', { name: 'عنوان', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'خلاصهٔ پاسخ‌محور', exact: true }).fill('این خلاصهٔ آزمایشی برای آزمون درج و انتشار مقاله و نمایش تصویر در خانه نوشته شده است.');
  const wysiwyg = editor.locator('.jodit-wysiwyg');
  await wysiwyg.fill('انتخاب لولای مناسب به وزن و ضخامت درب بستگی دارد. '.repeat(9).trim());

  const uploadImage = async (alt: string, selectButton: string) => {
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('فایل تصویر وبلاگ').setInputFiles(join(__dirname, 'fixtures', 'product-detail.png'));
    await dialog.getByRole('textbox', { name: 'متن جایگزین فارسی برای فایل' }).fill(alt);
    await tap(dialog.getByRole('button', { name: 'بارگذاری تصویر', exact: true }));
    await expect(dialog.getByRole('button', { name: selectButton, exact: true })).toBeEnabled({ timeout: 35_000 });
    await expect(dialog.locator('img')).toBeVisible();
    await tap(dialog.getByRole('button', { name: selectButton, exact: true }));
    await expect(dialog).toBeHidden();
  };

  await tap(page.getByRole('button', { name: 'بارگذاری یا انتخاب تصویر شاخص' }));
  await uploadImage(coverAlt, 'انتخاب تصویر شاخص');
  await wysiwyg.press('End');
  await tap(editor.locator('.jodit-toolbar-button_image button'));
  await uploadImage(inlineAlt, 'درج در مقاله');
  await expect(wysiwyg.locator('img')).toHaveAttribute('data-media-id', /^[A-Za-z0-9_-]+$/u);
  await expect(wysiwyg.locator('img')).toHaveAttribute('alt', inlineAlt);
  await expect(page.getByRole('textbox', { name: 'عنوان', exact: true })).toHaveValue(title);

  const created = page.waitForResponse(response => isApiExact(response, '/blog/admin/posts', 'POST'));
  await tap(page.getByRole('button', { name: 'ایجاد پیش‌نویس' }));
  const createdResponse = await created;
  expect(createdResponse.ok()).toBe(true);
  const { data: { post } } = await createdResponse.json() as { data: { post: { id: string; slug: string; bodyHtml: string; coverMediaId: string | null } } };
  expect(post.bodyHtml).toContain(inlineAlt);
  expect(post.coverMediaId).toBeTruthy();
  await expect(page).toHaveURL(new RegExp(`/blog/${post.id}$`, 'u'));
  await expect(page.getByRole('button', { name: 'انتشار', exact: true })).toBeEnabled();
  const publicOrigin = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';
  const path = `/blog/${encodeURIComponent(post.slug)}`;
  const homeHtml = async () => {
    const response = await request.get(publicOrigin);
    expect(response.status()).toBe(200);
    return response.text();
  };
  expect(await homeHtml()).not.toContain(`href="${path}"`);

  const transition = (button: string) => {
    const response = page.waitForResponse(value => isApiExact(value, `/blog/admin/posts/${post.id}/transition`, 'POST'));
    return tap(page.getByRole('button', { name: button, exact: true })).then(() => response);
  };
  expect((await transition('انتشار')).ok()).toBe(true);
  const freshDialog = page.getByRole('dialog', { name: 'تأیید مجدد عملیات حساس' });
  await expect(freshDialog).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login$/u);
  await expect.poll(homeHtml, { timeout: 75_000, intervals: [1_000, 3_000, 5_000] }).toContain(`href="${path}"`);
  expect(await homeHtml()).toContain(`alt="${coverAlt}"`);
  const published = await request.get(`${publicOrigin}${path}`);
  expect(published.ok()).toBe(true);
  expect(await published.text()).toContain(`alt="${inlineAlt}"`);

  const denied = await transition('خارج‌کردن از انتشار');
  expect(denied.status()).toBe(401);
  expect(await denied.json()).toMatchObject({ code: 'AUTH_REAUTHENTICATION_REQUIRED' });
  await expect(freshDialog).toBeVisible();
  const credentials = staffCredentials();
  await freshDialog.getByLabel('شناسه کارکن').fill(credentials.identifier);
  await freshDialog.getByLabel('رمز عبور').fill(credentials.password);
  await tap(freshDialog.getByRole('button', { name: 'ادامه', exact: true }));
  const totp = freshDialog.getByLabel('کد تایید شش‌رقمی');
  await expect(totp).toBeVisible();
  await waitForFreshTotpStep();
  await totp.fill(await generate({ secret: credentials.totpSecret }));
  await tap(freshDialog.getByRole('button', { name: 'ورود', exact: true }));
  await expect(freshDialog).toBeHidden();
  expect((await transition('خارج‌کردن از انتشار')).ok()).toBe(true);
  await expect.poll(homeHtml, { timeout: 75_000, intervals: [1_000, 3_000, 5_000] }).not.toContain(`href="${path}"`);
});
