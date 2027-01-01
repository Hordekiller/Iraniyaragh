import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
import { BlogNavProvider } from '../../lib/blog-nav'
import { FooterSettingsContext } from '../../lib/footer-settings-context'
import { FooterExtras, FooterQuickLinks } from './FooterLinks'

function show(config = defaultStorefrontFooter(), hasBlog = true) {
  return render(<MemoryRouter><BlogNavProvider hasBlog={hasBlog}><FooterSettingsContext.Provider value={config}><FooterQuickLinks /><FooterExtras /></FooterSettingsContext.Provider></BlogNavProvider></MemoryRouter>)
}
it('retains fifteen grouped routes and each has a local icon', () => {
  show()
  const nav = within(screen.getByRole('navigation'))
  const links = nav.getAllByRole('link')
  expect(links).toHaveLength(15)
  expect(links.every(link => link.querySelector('svg[aria-hidden="true"]'))).toBe(true)
  expect(links.map(link => link.getAttribute('href'))).toEqual(['/categories','/search','/cart','/custom-doors','/account/trade','/account','/orders','/help/checkout','/help/returns-support','/contact','/help','/about','/blog','/policies/privacy','/policies/terms'])
  expect(screen.queryByText('مسیریابی فروشگاه')).not.toBeInTheDocument()
})
it('respects changed labels, visibility, ordering and missing blog', () => {
  const config = defaultStorefrontFooter()
  config.quickLinks.reverse()
  config.groups.reverse()
  config.groups[0]!.label = 'گروه جدید'
  config.quickLinks[0]!.label = 'شرایط جدید'
  config.quickLinks[1]!.enabled = false
  show(config, false)
  expect(screen.getAllByRole('link')[0]).toHaveTextContent('شرایط جدید')
  expect(screen.getByRole('heading', { name: 'گروه جدید' })).toBeInTheDocument()
  expect(screen.queryByText('حریم خصوصی')).not.toBeInTheDocument()
  expect(screen.queryByText('مقالات و راهنماها')).not.toBeInTheDocument()
})
it.each([
  ['Mozilla/5.0 (Linux; Android 14; Pixel 8)', true],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', false],
  ['Mozilla/5.0 (X11; Linux x86_64)', false],
])('only recommends app on Android: %s', (ua, android) => {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  const config = defaultStorefrontFooter()
  config.androidApps = [
    { provider: 'cafeBazaar', enabled: true, label: 'دریافت برنامه از کافه بازار', url: 'https://cafebazaar.ir/app/com.iraniyaragh.app' },
    { provider: 'myket', enabled: true, label: 'دریافت برنامه از مایکت', url: 'https://myket.ir/app/com.iraniyaragh.app' },
    { provider: 'googlePlay', enabled: false, label: 'دریافت برنامه از گوگل پلی', url: '' },
  ]
  config.directions = { enabled: true, label: 'نقشهٔ آزمایشی', url: 'https://www.google.com/maps/search/?api=1&query=example' }
  show(config)
  expect(screen.getByRole('link', { name: /نقشهٔ آزمایشی/ })).toHaveAttribute('rel', 'noopener noreferrer')
  const app = screen.queryByRole('link', { name: /دریافت برنامه از مایکت/ })
  if (android) {
    expect(app).toHaveAttribute('href', config.androidApps[1]!.url)
    const region = within(screen.getByRole('region', { name: 'دریافت برنامه اندروید' }))
    expect(region.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([config.androidApps[0]!.url, config.androidApps[1]!.url])
  } else expect(app).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /دریافت برنامه از گوگل پلی/ })).not.toBeInTheDocument()
})
