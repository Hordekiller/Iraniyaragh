import { expect, test } from '@playwright/test'

test('category brand counts respect the full selection and retain a chosen zero-result brand', async ({ page }) => {
  const path = '/categories/power-tools?ids=p-101,p-103'
  await page.goto(path)
  const brands = page.locator('select[name="brand"]')
  await expect(brands.locator('option')).toHaveText(['همهٔ برندها', 'Ronix (۱)'])
  await page.goto(path + '&brand=hans')
  await expect(brands).toHaveValue('hans')
  await expect(brands.locator('option[value="hans"]')).toHaveText('Hans (۰)')
  await expect(page.getByText('کالایی با این شرایط یافت نشد')).toBeVisible()
  await brands.selectOption('ronix')
  await page.getByRole('button', { name: 'اعمال فیلتر' }).press('Enter')
  await expect(page.locator('a[href="/products/ronix-2210-hammer-drill"]').first()).toBeVisible()
  await expect(brands.locator('option[value="hans"]')).toHaveCount(0)
})
