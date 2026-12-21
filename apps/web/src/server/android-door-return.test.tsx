import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Page, { generateMetadata } from '../app/[...path]/page'
import PrivateRoutes from '../components/next/PrivateRoutes'

afterEach(() => vi.unstubAllEnvs())

describe('payment return for the exact custom door order', () => {
  it('shows the same explicit link in the server intro and the active client route only', async () => {
    vi.stubEnv('APP_ENVIRONMENT', 'test')
    vi.stubEnv('ANDROID_PAYMENT_RETURN_ENABLED', 'true')
    const path = ['account', 'custom-doors', 'door_431']
    const href = '/app/payment-return?order=door_431'
    const server = await Page({ params: Promise.resolve({ path }) })
    expect(renderToStaticMarkup(server)).toContain(href)
    const client = (location: string, enabled: boolean) => renderToStaticMarkup(
      <MemoryRouter initialEntries={[location]}><PrivateRoutes androidReturnEnabled={enabled} /></MemoryRouter>,
    )
    expect(client('/account/custom-doors/door_431', true)).toContain(href)
    expect(client('/account/custom-doors/door_431', false)).not.toContain(href)
    expect(client('/account/custom-doors', true)).not.toContain('/app/payment-return')
    expect(client('/account/custom-doors/door%3FStatus%3DOK', true)).not.toContain('/app/payment-return')
    vi.stubEnv('ANDROID_PAYMENT_RETURN_ENABLED', 'false')
    expect(renderToStaticMarkup(await Page({ params: Promise.resolve({ path }) }))).not.toContain(href)
  })
})

it('offers the exact ordinary order only on the result page, never on the pay, list or invoice routes', async () => {
  vi.stubEnv('APP_ENVIRONMENT', 'test')
  vi.stubEnv('ANDROID_PAYMENT_RETURN_ENABLED', 'true')
  const result = { params: Promise.resolve({ path: ['payment', 'ordinary_1', 'result'] }) }
  expect((await generateMetadata(result)).robots.index).toBe(false)
  expect(renderToStaticMarkup(await Page(result))).toContain('/app/payment-return?order=ordinary_1')
  for (const path of [['payment', 'ordinary_1'], ['orders'], ['account', 'invoices'], ['account', 'custom-doors']]) {
    const view = await Page({ params: Promise.resolve({ path }) })
    expect(renderToStaticMarkup(view)).not.toContain('/app/payment-return')
  }
})
