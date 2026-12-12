import { expect, it } from 'vitest'
import { sourceFromReferrer } from './sales-source'

it('recognizes only the approved channel domains and real subdomains', () => {
  expect(sourceFromReferrer('https://torob.com/product/linked')).toBe('TOROB')
  expect(sourceFromReferrer('https://www.emalls.ir/')).toBe('EMALLS')
  expect(sourceFromReferrer('https://emalls.ir.example.com/')).toBeUndefined()
  expect(sourceFromReferrer('https://example.com/?ref=https://torob.com')).toBeUndefined()
  expect(sourceFromReferrer('')).toBeUndefined()
})
