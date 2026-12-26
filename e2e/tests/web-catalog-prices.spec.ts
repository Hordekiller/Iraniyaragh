import { expect, test } from '@playwright/test'

test.use({ javaScriptEnabled: false })

test('catalog prices preserve Persian toman input, correct errors and retain exact legacy rial links', async ({ page }) => {
  const navigation = { waitUntil: 'domcontentloaded' } as const
  expect((await page.goto('/catalog', navigation))?.status()).toBe(200)
  const min = page.getByLabel('کمترین قیمت (تومان)')
  const max = page.getByLabel('بیشترین قیمت (تومان)')
  await min.fill('۲۸۰۰۰۰')
  await max.fill('٢٧٠٠٠٠')
  await Promise.all([
    page.waitForURL(url => url.searchParams.get('maxPriceToman') === '٢٧٠٠٠٠', navigation),
    max.press('Enter'),
  ])
  await expect(page.locator('#catalog-price-error')).toBeVisible()
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/u)
  await expect(min).toHaveValue('۲۸۰۰۰۰')
  await max.fill('٣۰۰۰۰۰')
  await Promise.all([
    page.waitForURL(url => url.searchParams.get('maxPriceToman') === '٣۰۰۰۰۰', navigation),
    max.press('Enter'),
  ])
  await expect(page.locator('#catalog-price-error')).toHaveCount(0)
  expect((await page.reload(navigation))?.status()).toBe(200)
  await expect(max).toHaveValue('٣۰۰۰۰۰')
  expect(new URL(page.url()).searchParams.get('minPriceToman')).toBe('۲۸۰۰۰۰')
  expect((await page.goto('/catalog?minPrice=280001', navigation))?.status()).toBe(200)
  await expect(page.getByLabel('کمترین قیمت (ریال)')).toHaveValue('280001')
})
