import { describe, expect, it } from 'vitest'
import { validatedHomepageHero } from './homepage-hero'

const desktopImage = { url: '/images/hero.webp', width: 1200, height: 600 }
const base = { id: 'hero-1', title: 'انتخاب یراق', subtitle: null, ctaLabel: 'مشاهده', href: '/search?q=hinge', imageAlt: 'یراق', desktopImage, mobileImage: null }

describe('public homepage hero projection', () => {
  it('preserves published copy, order, dimensions and mobile artwork without private extra fields', () => {
    const second = { ...base, id: 'hero-2', subtitle: 'اطلاعات', href: 'https://example.test/shop', desktopImage: { ...desktopImage, url: 'http://127.0.0.1:9000/media.webp' }, mobileImage: { url: 'https://example.test/mobile.webp', width: 480, height: 640 } }
    expect(validatedHomepageHero([{ ...base, unexpected: 'not public', desktopImage: { ...desktopImage, private: 'not public' } }, second])).toEqual([base, second])
    expect(validatedHomepageHero([])).toEqual([])
  })

  it.each([
    undefined, null, {}, [null], [{ ...base, id: 7 }], [{ ...base, id: '' }], [base, base], Array.from({length: 5}, (_, i) => ({...base, id: 'hero-' + i})),
    [{ ...base, title: 42 }], [{ ...base, title: ' ' }], [{ ...base, title: 'x'.repeat(81) }], [{ ...base, subtitle: 42 }], [{ ...base, ctaLabel: '' }],
    [{ ...base, href: '' }], [{ ...base, href: '//example.test' }], [{ ...base, href: '/bad path' }], [{ ...base, href: '/bad\\path' }], [{ ...base, href: 'javascript:alert(1)' }], [{ ...base, href: 'http://example.test/shop' }], [{ ...base, href: 'relative' }], [{ ...base, href: 'https://example.test/\x01' }],
    [{ ...base, imageAlt: null }], [{ ...base, desktopImage: null }], [{ ...base, desktopImage: { ...desktopImage, url: 12 } }], [{ ...base, desktopImage: { ...desktopImage, url: 'data:image/svg+xml;base64,xxx' } }], [{ ...base, desktopImage: { ...desktopImage, width: '1200' } }], [{ ...base, desktopImage: { ...desktopImage, width: 0 } }], [{ ...base, desktopImage: { ...desktopImage, height: 0.5 } }], [{ ...base, mobileImage: {} }],
  ].map(value => ({ value })))('rejects malformed or unsafe public slide %j without silently treating it as disabled', ({ value }) => {
    expect(validatedHomepageHero(value)).toBeNull()
  })
})
