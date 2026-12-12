import { afterEach, expect, it, vi } from 'vitest'
import { CONSENT_KEY } from '../components/analytics/analytics-policy'
import { keepSalesSource, readSalesSource, sourceFromReferrer } from './sales-source'

const storageKey = 'iranyaragh:sales-source'
afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

it('recognizes only the approved channel domains and real subdomains', () => {
  expect(sourceFromReferrer('https://torob.com/product/linked')).toBe('TOROB')
  expect(sourceFromReferrer('https://www.torob.com/')).toBe('TOROB')
  expect(sourceFromReferrer('https://emalls.ir/')).toBe('EMALLS')
  expect(sourceFromReferrer('https://www.emalls.ir/')).toBe('EMALLS')
  expect(sourceFromReferrer('https://emalls.ir.example.com/')).toBeUndefined()
  expect(sourceFromReferrer('https://example.com/?ref=https://torob.com')).toBeUndefined()
  expect(sourceFromReferrer('ftp://torob.com/')).toBeUndefined()
  expect(sourceFromReferrer('')).toBeUndefined()
})

it('keeps only consented channel values through internal navigation', () => {
  const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://torob.com/')
  keepSalesSource()
  expect(readSalesSource()).toBeUndefined()
  window.localStorage.setItem(CONSENT_KEY, 'accepted')
  keepSalesSource()
  expect(readSalesSource()).toBe('TOROB')
  referrer.mockReturnValue('https://iraniyaragh.com/')
  keepSalesSource()
  expect(readSalesSource()).toBe('TOROB')
  window.sessionStorage.setItem(storageKey, 'EMALLS')
  expect(readSalesSource()).toBe('EMALLS')
  window.sessionStorage.setItem(storageKey, 'UNRECOGNIZED')
  expect(readSalesSource()).toBeUndefined()
  window.localStorage.removeItem(CONSENT_KEY)
  keepSalesSource()
  expect(window.sessionStorage.getItem(storageKey)).toBeNull()
})

it('allows checkout when session storage fails', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage unavailable') })
  expect(() => keepSalesSource()).not.toThrow()
  expect(readSalesSource()).toBeUndefined()
})
