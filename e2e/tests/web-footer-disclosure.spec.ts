import { expect, test } from '@playwright/test'

const origin = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174'

test('footer links are in the initial document and disclosure works by keyboard', async ({ page }) => {
  const response = await page.goto(origin)
  expect(response?.ok()).toBe(true)
  const footerHtml = (await response!.text()).match(/<footer[\s\S]*?<\/footer>/u)?.[0]
  expect(footerHtml).toContain('href="/help"')
  expect(footerHtml).toMatch(/<details class=/u)

  const footer = page.getByRole('contentinfo')
  const details = footer.locator('details')
  const summary = details.locator('summary')
  const help = details.locator('a[href="/help"]')
  await expect(details).toHaveJSProperty('open', false)
  await expect(help).toBeHidden()

  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(details).toHaveJSProperty('open', true)
  await expect(summary).toBeFocused()
  await expect(help).toBeVisible()
  expect(page.url()).not.toContain('#')
  await page.keyboard.press('Space')
  await expect(details).toHaveJSProperty('open', false)
  await expect(summary).toBeFocused()
  await expect(help).toBeHidden()
})
