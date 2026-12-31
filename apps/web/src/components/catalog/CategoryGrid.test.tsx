import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { CategoryGrid } from './CategoryGrid'
import type { CatalogCategory } from '../../services/catalog/types'

const category: CatalogCategory = { id: 'c', name: 'لولا', slug: 'hinges', parentId: null, productCount: 4, image: '/media/full.jpeg' }
const thumbnail = { url: '/media/actual-small.webp', width: 160, height: 160 }

describe('CategoryGrid', () => {
  it('uses the exact public thumbnail in the compact grid and falls back to the original on error', () => {
    const { container } = render(<MemoryRouter><CategoryGrid categories={[{ ...category, thumbnail }]} compact /></MemoryRouter>)
    const img = container.querySelector('img')!
    expect(img).toHaveAttribute('src', thumbnail.url)
    expect(img).toHaveClass('size-12', 'object-contain')
    expect(img).toHaveAttribute('width', '56')
    expect(img).toHaveAttribute('height', '56')
    expect(img).toHaveAttribute('loading', 'lazy')
    expect(screen.getByRole('link', { name: 'لولا' })).toHaveAttribute('href', '/categories/hinges')
    fireEvent.error(img)
    expect(img).toHaveAttribute('src', category.image)
    fireEvent.error(img)
    expect(img).toHaveAttribute('src', category.image)
  })

  it('preserves older custom images and the icon fallback for categories without images', () => {
    const { container } = render(<MemoryRouter><CategoryGrid compact categories={[category, { ...category, id: 'empty', slug: 'empty', name: 'اتصالات', image: '' }]} /></MemoryRouter>)
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(container.querySelector('img')).toHaveAttribute('src', category.image)
    expect(screen.getByRole('link', { name: 'اتصالات' }).querySelector('svg')).toBeInTheDocument()
  })

  it('leaves the noncompact grid unchanged', () => {
    const { container } = render(<MemoryRouter><CategoryGrid categories={[{ ...category, thumbnail }]} /></MemoryRouter>)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('link', { name: 'لولا' })).toBeInTheDocument()
  })
})
