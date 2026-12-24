import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StoreBrandLogo } from './StoreBrandLogo'

describe('approved brand identity', () => {
  it.each(['responsive', 'wordmark', 'inline'] as const)('keeps %s branding textual for assistive technology without duplicate visible copy', variant => {
    const view = render(<a href="/"><StoreBrandLogo variant={variant} /></a>)
    expect(screen.getByRole('link', { name: 'ایرانی یراق' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'ایرانی یراق' })).toHaveAttribute('src', '/brand/wordmark-ui-432.webp?v=20261224')
    const image = screen.getByRole('img', { name: 'ایرانی یراق' })
    expect(image.getAttribute('srcset')).toContain('/brand/wordmark-ui-192.webp?v=20261224 192w')
    expect(image.getAttribute('srcset')).toContain('/brand/wordmark-ui-864.webp?v=20261224 864w')
    expect(image).toHaveAttribute('width', '432')
    expect(image).toHaveAttribute('height', '147')
    expect(image).not.toHaveAttribute('loading')
    expect(view.container.textContent).toBe('')
  })
  it('defers only an explicitly offscreen instance and retains dimension and accessible name', () => {
    render(<StoreBrandLogo variant="wordmark" loading="lazy" />)
    const image = screen.getByRole('img', { name: 'ایرانی یراق' })
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('sizes', '270px')
  })
})
