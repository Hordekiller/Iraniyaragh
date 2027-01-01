// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import manifest from './manifest'

it('uses standalone RTL Persian metadata and explicit safe icon purposes', () => {
  const result = manifest()
  expect(result).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'fa', dir: 'rtl' })
  expect(result.icons).toEqual([
    { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  ])
})
it('retains the exact owner icon and serves faithful sizes including Apple touch icon', () => {
  for (const size of [180, 192, 512]) {
    const png = readFileSync(new URL(`../../public/pwa/icon-${size}.png`, import.meta.url))
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size])
    if (size === 512) {
      expect(png.byteLength).toBe(270264)
      expect(createHash('sha256').update(png).digest('hex')).toBe('6f83854f92361cb1c75067c3c6da4c54bae88d70bc8b9d67741ea339cbcd8dfa')
    }
  }
})
