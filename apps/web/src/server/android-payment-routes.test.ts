// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { GET as association } from '../app/.well-known/assetlinks.json/route'
import { GET as start } from '../app/app/payment-start/route'
import { GET as fallback } from '../app/app/payment-return/route'
import { ROUTES } from '../lib/routes'

afterEach(() => vi.unstubAllEnvs())

it('serves the three payment routes under one deployment gate and never starts a transaction', async () => {
  const origin = 'https://iraniyaragh.com'
  const open = () => start(new Request(origin + '/app/payment-start'))
  const back = () => fallback(new Request(origin + '/app/payment-return?order=qa_431'))
  vi.stubEnv('APP_ENVIRONMENT', 'production')
  vi.stubEnv('PUBLIC_WEB_ORIGIN', origin)
  vi.stubEnv('ANDROID_PAYMENT_RETURN_ENABLED', 'false')
  for (const response of [open(), back(), association()]) expect(response.status).toBe(404)
  vi.stubEnv('ANDROID_PAYMENT_RETURN_ENABLED', 'true')
  for (const response of [open(), back(), association()]) {
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('cache-control')).toContain('no-store')
  }
  expect(await open().text()).not.toContain('/orders/')
  const html = await back().text()
  expect(html).toContain('href="' + ROUTES.paymentResult('qa_431') + '"')
  expect(html).not.toContain('href="' + ROUTES.payment('qa_431') + '"')
  expect((await association().json()).map((entry: { target: { package_name: string } }) => entry.target.package_name)).toEqual(['com.agon.app', 'com.iraniyaragh.app'])
})
