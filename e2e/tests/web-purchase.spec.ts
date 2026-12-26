import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import {
  createExternalRequestsTracker,
  signInFixtureCustomer,
  tap,
} from './helpers'

async function addFirstProduct(page: Page) {
  const product = 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰'
  const firstCard = page.locator('[data-shop-list^="home-category-"] [data-shop-product]').filter({
    has: page.getByRole('heading', { name: product, exact: true }),
  }).first()
  await expect(firstCard.getByRole('button', { name: `افزودن به سبد خرید: ${product}`, exact: true })).toBeEnabled()
  await tap(firstCard.getByRole('link', { name: `دیدن محصول: ${product}`, exact: true }))
  await expect(page).toHaveURL(/\/products\/ronix-2210-hammer-drill$/)
  const add = page.getByRole('button', { name: 'افزودن به سبد خرید', exact: true })
  await expect(add).toBeVisible()
  await tap(add)
  await expect(page.getByText('به سبد خرید افزوده شد')).toBeVisible()
}

test.describe('web: fixture purchase journey', () => {
  test('creates a pending-payment order without simulating a successful payment', async ({
    page,
  }) => {
    const network = createExternalRequestsTracker(page)

    await signInFixtureCustomer(page)
    await addFirstProduct(page)
    await tap(page.getByRole('link', { name: /سبد خرید،/ }).first())
    await expect(page.getByRole('heading', { name: 'سبد خرید' })).toBeVisible()
    await tap(page.getByRole('link', { name: 'ادامه فرایند خرید' }))
    await expect(
      page.getByRole('heading', { name: 'آدرس و روش ارسال' }),
    ).toBeVisible()

    await tap(page.getByRole('button', { name: 'محاسبه هزینه ارسال' }))
    await expect(page.getByText('نام تحویل‌گیرنده را وارد کنید.')).toBeVisible()
    await expect(
      page.getByText('شماره موبایل معتبر ۱۱ رقمی وارد کنید.'),
    ).toBeVisible()
    await expect(
      page.getByText('کد پستی معتبر ۱۰ رقمی وارد کنید.'),
    ).toBeVisible()

    await page.getByLabel('نام تحویل‌گیرنده').fill('علی رضایی')
    await page.getByLabel('شماره موبایل').fill('۰۹۱۲۳۴۵۶۷۸۹')
    await page.getByLabel('استان').selectOption({ label: 'تهران' })
    await page.getByLabel('شهر').fill('تهران')
    await page.getByLabel('کد پستی').fill('۱۲۳۴۵۶۷۸۹۰')
    await page
      .getByLabel('نشانی کامل')
      .fill('خیابان ولیعصر، کوچه ابزار، پلاک ۱۰')
    await tap(page.getByRole('button', { name: 'محاسبه هزینه ارسال' }))
    await expect(
      page.getByRole('radio', { name: /ارسال استاندارد/ }),
    ).toBeChecked()
    await tap(page.getByRole('button', { name: 'ثبت سفارش' }))

    await expect(
      page.getByRole('heading', { name: 'سفارش در انتظار پرداخت است' }),
    ).toBeVisible()
    await expect(page.getByText(/موفقیت پرداخت فقط پس از تأیید سرور نمایش داده می‌شود/)).toBeVisible()
    await tap(page.getByRole('button', { name: 'پرداخت با زرین‌پال' }))
    await expect(page.getByRole('main').getByRole('alert')).toContainText('درگاه پرداخت موقتاً در دسترس نیست')
    await expect(page.getByRole('heading', { name: 'سفارش در انتظار پرداخت است' })).toBeVisible()
    await tap(page.getByRole('link', { name: 'جزئیات سفارش' }))
    await expect(
      page.getByRole('heading', { level: 1, name: /^سفارش DEV-/ }),
    ).toBeVisible()
    await expect(page.getByText('پرداختی آغاز نشده')).toBeVisible()

    await network.assertNone()
  })

  test('keeps checkout form accessible across cart, checkout and orders routes', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await signInFixtureCustomer(page)
    await addFirstProduct(page)

    await tap(page.getByRole('link', { name: /سبد خرید،/ }).first())
    for (const route of ['/cart', '/checkout', '/orders']) {
      const network = createExternalRequestsTracker(page)
      if (route === '/checkout') {
        await tap(page.getByRole('link', { name: 'ادامه فرایند خرید' }))
      }
      if (route === '/orders') {
        // Shop navigation is active after entering the product journey. The
        // authenticated account menu exposes orders on both viewport sizes.
        // The account page's shortcuts wait for `/customers/me`, which fixture
        // auth intentionally cannot satisfy against the real API.
        await tap(page.getByRole('button', { name: 'حساب کاربری' }).first())
        await tap(page.getByRole('menuitem', { name: /سفارش‌های من/ }))
        await expect(page.getByRole('menu')).toBeHidden()
      }
      await expect(page).toHaveURL(new RegExp(`${route}$`))
      await network.assertNone()
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      const criticalSerious = results.violations.filter(
        (violation) =>
          violation.impact === 'critical' || violation.impact === 'serious',
      )
      expect(
        criticalSerious,
        `${route}: ${JSON.stringify(
          criticalSerious.map((violation) => violation.help),
          null,
          2,
        )}`,
      ).toEqual([])
    }
  })
})

test('customer explicitly selects and removes an exact server points discount at checkout', async ({ page }) => {
  await page.route('**/api/v1/loyalty/me/redemption?*', route => route.fulfill({ json: { data: { options: [
    { version: 3, percent: 5, points: '14', key: 'a'.repeat(64), discountIrr: '9000', payableIrr: '141005' },
  ] } } }))
  await signInFixtureCustomer(page)
  await addFirstProduct(page)
  await tap(page.getByRole('link', { name: /سبد خرید،/ }).first())
  await tap(page.getByRole('link', { name: 'ادامه فرایند خرید' }))
  await page.getByLabel('نام تحویل‌گیرنده').fill('علی رضایی')
  await page.getByLabel('شماره موبایل').fill('۰۹۱۲۳۴۵۶۷۸۹')
  await page.getByLabel('استان').selectOption({ label: 'تهران' })
  await page.getByLabel('شهر').fill('تهران')
  await page.getByLabel('کد پستی').fill('۱۲۳۴۵۶۷۸۹۰')
  await page.getByLabel('نشانی کامل').fill('خیابان ولیعصر، کوچه ابزار، پلاک ۱۰')
  await tap(page.getByRole('button', { name: 'محاسبه هزینه ارسال' }))
  const without = page.getByRole('radio', { name: 'بدون استفاده از امتیاز' })
  await expect(without).toBeChecked()
  await tap(page.getByRole('radio', { name: /۱۴ امتیاز/ }))
  await expect(page.getByText(/۱۴۱۰۰۵ ریال/)).toBeVisible()
  await tap(without)
  await expect(page.getByText(/۱۴۱۰۰۵ ریال/)).toHaveCount(0)
})
