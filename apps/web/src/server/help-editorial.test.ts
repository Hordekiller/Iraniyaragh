import { afterEach, expect, it, vi } from 'vitest'
import { HELP_TOPICS } from '../lib/help-content'
import { apiOrigin } from './catalog'
import { publishedHelpTopics } from './help-editorial'

vi.mock('server-only', () => ({}))
vi.mock('./catalog', () => ({ apiOrigin: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

it('uses built-in topics when the configured internal origin is invalid', async () => {
  vi.mocked(apiOrigin).mockImplementation(() => { throw new Error('invalid origin') })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  expect(await publishedHelpTopics()).toEqual(HELP_TOPICS)
  expect(fetch).not.toHaveBeenCalled()
})
