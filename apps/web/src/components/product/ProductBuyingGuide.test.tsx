import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductBuyingGuide } from './ProductBuyingGuide'

describe('product buying guide', () => {
  it.each([
    ['kolity-k63-soft-close-overlay-hinge', '/blog/how-to-choose-soft-close-cabinet-hinges'],
    ['asia-ball-bearing-drawer-slide', '/blog/drawer-slide-measuring-guide'],
    ['s-turk-cabinet-lock', '/blog/replace-cabinet-drawer-lock'],
  ])('renders one crawlable buying guide link for %s', (slug, destination) => {
    const markup = renderToStaticMarkup(<ProductBuyingGuide slug={slug} />)
    const dom = new DOMParser().parseFromString(markup, 'text/html')
    const section = dom.querySelector('section[aria-labelledby="product-buying-guide"]')
    expect(section?.querySelector('h2')?.id).toBe('product-buying-guide')
    expect(Array.from(section?.querySelectorAll('a') ?? [], link => link.getAttribute('href'))).toEqual([destination])
    expect(section?.querySelector('a')?.textContent?.trim()).toBeTruthy()
    expect(section?.querySelector('a[rel~="nofollow"]')).toBeNull()
  })

  it.each(['unrelated-product', 'constructor', '__proto__'])('does not render a guide for %s', slug => {
    expect(renderToStaticMarkup(<ProductBuyingGuide slug={slug} />)).toBe('')
  })
})
