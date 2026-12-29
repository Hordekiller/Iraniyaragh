import { afterEach, expect, it, vi } from 'vitest'

const key = 'iraniyaragh:help-tour'
afterEach(() => {
  window.sessionStorage.removeItem(key)
  vi.resetModules()
})

it('restores the step for this tab and clears it when the guide is disabled', async () => {
  window.sessionStorage.setItem(key, JSON.stringify({ id: 'checkout', index: 2 }))
  const { getTourState, setHelperEnabled } = await import('./help-tour-state')
  expect(getTourState()).toEqual({ id: 'checkout', index: 2 })
  setHelperEnabled(false)
  expect(getTourState()).toBeNull()
  expect(window.sessionStorage.getItem(key)).toBeNull()
})

it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2'])('ignores an invalid saved step %s', async index => {
  window.sessionStorage.setItem(key, JSON.stringify({ id: 'checkout', index }))
  const { getTourState } = await import('./help-tour-state')
  expect(getTourState()).toBeNull()
})
