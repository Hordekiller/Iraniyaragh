import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FooterIosInstall } from './FooterIosInstall'
const config = { enabled: true, label: 'نصب در آیفون و آیپد' }
function device(ua: string, platform = 'iPhone', touches = 5, standalone = false, media = false) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: media, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: touches })
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone })
}
afterEach(() => {
  Reflect.deleteProperty(navigator, 'maxTouchPoints')
  Reflect.deleteProperty(navigator, 'standalone')
  vi.unstubAllGlobals()
})
it.each([
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5],
  ['Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 'iPad', 5],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 5],
])('offers localized manual guidance on %s', (ua, platform, touches) => {
  device(ua, platform, touches)
  render(<FooterIosInstall config={config} />)
  const button = screen.getByRole('button', { name: config.label })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(/Add to Home Screen/)).not.toBeInTheDocument()
  fireEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument()
  expect(screen.getByText(/Share/)).toBeInTheDocument()
  expect(screen.getByText(/Open as Web App/)).toBeInTheDocument()
  expect(screen.getByText(/اتصال اینترنت لازم است/)).toBeInTheDocument()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})
it.each([
  ['Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5, false, false],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 0, false, false],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5, true, false],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5, false, true],
])('does not offer installation outside normal iOS browsing: %s', (ua, platform, touches, standalone, media) => {
  device(ua, platform, touches, standalone, media)
  render(<FooterIosInstall config={config} />)
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})
it('is disabled until the operator explicitly enables it', () => {
  device('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')
  render(<FooterIosInstall config={{ ...config, enabled: false }} />)
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})
