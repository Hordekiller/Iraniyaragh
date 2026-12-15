import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? '@playwright/test')

const source = await readFile('apps/web/src/index.css', 'utf8')
const asset = await readFile('apps/web/public/support-chat.webp')
const browser = await chromium.launch({ headless: true })
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'no-preference' })
    for (const product of [false, true]) {
      await page.setContent(`<!doctype html><html dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><style>*,::before,::after{box-sizing:border-box}${source.split('\n').filter(line => !line.startsWith('@import')).join('\n')}</style><body>
      <a class="custom-door-floating ${product ? 'custom-door-floating-product' : ''}">سفارش درب دکوفیکس</a>
      <div class="contact-launcher support-preview-launcher ${product ? 'contact-launcher-product' : ''}">
      <button class="contact-launcher-button" aria-label="راه‌های ارتباط با فروشگاه"><img src="data:image/webp;base64,${asset.toString('base64')}" width="26" height="26" alt="" /><span>پشتیبانی</span></button></div>
      </body></html>`)
      const chat = page.getByRole('button')
      const a = await chat.boundingBox(); const b = await page.locator('.custom-door-floating').boundingBox()
      assert.ok(a && b)
      assert.ok(Math.abs((a.x + a.width) - (b.x + b.width)) < 1)
      assert.ok(b.y - (a.y + a.height) >= 4, 'insufficient launcher gap')
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= width)
      const details = await chat.evaluate(button => ({
        motion: getComputedStyle(button, '::after').animationIterationCount,
        image: button.querySelector('img').naturalWidth,
      }))
      assert.equal(details.motion, '1')
      assert.equal(details.image, 128)
      await page.keyboard.press('Tab')
      assert.equal(await chat.evaluate(button => button.matches(':focus-visible')), true)
      assert.equal(await chat.evaluate(button => getComputedStyle(button).outlineWidth), '3px')
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await page.getByRole('button').evaluate(button => getComputedStyle(button, '::after').animationName), 'none')
    await page.close()
  }
  console.log('Passed: 320px, 390px, 1280px; standard and product dock; focus, one-shot ring, reduced motion and artwork.')
} finally {
  await browser.close()
}
