import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Page from '../app/[...path]/page'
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
