import { afterEach, expect, it, vi } from 'vitest'
import type { BlogPublicList } from '@iranyaragh/contracts'
import { blogPresence } from './blog-presence'

const list = (total: number) => ({ items: [], meta: { total, perPage: 12, pages: 1, page: 1 } }) as BlogPublicList
afterEach(() => { vi.useRealTimers() })

it('shares concurrent navigation requests, expires, and fails closed on errors', async () => {
  vi.useFakeTimers()
  const load = vi.fn().mockResolvedValueOnce(list(1)).mockResolvedValueOnce(null).mockResolvedValueOnce(list(0))
  const nav = blogPresence(load)
  expect(await Promise.all([nav.read(), nav.read()])).toEqual([true, true])
  vi.advanceTimersByTime(4999)
  expect(await nav.read()).toBe(true)
  expect(load).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(await nav.read()).toBe(false)
  vi.advanceTimersByTime(500)
  expect(await nav.read()).toBe(false)
  expect(load).toHaveBeenCalledTimes(3)
})

it('a fresh empty homepage wins over a late navigation response', async () => {
  const nav = blogPresence(async () => list(1))
  const slow = nav.read()
  nav.observe(list(0))
  expect(await slow).toBe(false)
  expect(await nav.read()).toBe(false)
})
