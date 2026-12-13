import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { CompareProductButton, ComparisonLink, RemoveComparedProduct } from './CompareProducts'
import { comparisonHref, comparisonSlugs } from '../../lib/comparison'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

it('joins card selections and removes a selected product from the saved list', () => {
  const first = 'ریل-کشو'
  const second = 'cabinet-hinge'
  render(<MemoryRouter>
    <ComparisonLink />
    <CompareProductButton slug={first} name="ریل کشو" />
    <CompareProductButton slug={second} name="لولا" />
    <RemoveComparedProduct removeSlugs={[first]} slugs={[first, second]} name="ریل کشو" />
  </MemoryRouter>)

  expect(screen.queryByRole('region', { name: 'کالاهای انتخاب‌شده برای مقایسه' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'افزودن به مقایسه، ریل کشو' }))
  expect(screen.getByRole('button', { name: 'مقایسه' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'افزودن به مقایسه، لولا' }))
  expect(screen.getByRole('link', { name: 'فهرست مقایسه (۲)' })).toHaveAttribute('href', comparisonHref([first, second]))
  expect(screen.getByRole('button', { name: 'حذف از مقایسه، ریل کشو' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('link', { name: 'حذف ریل کشو از مقایسه' }))
  expect(screen.getByRole('button', { name: 'افزودن به مقایسه، ریل کشو' })).toHaveAttribute('aria-pressed', 'false')
  expect(comparisonSlugs(new URLSearchParams(comparisonHref([first, second]).split('?')[1]).getAll('product'))).toEqual([first, second])
})

it('bounds a manually edited URL and ignores invalid and duplicate slugs', () => {
  expect(comparisonSlugs(['first', 'first', '../unsafe', 'second', 'fifth'])).toEqual(['first', 'second'])
})

it('restores thumbnails on remount and clears the saved list', () => {
  const result = render(<MemoryRouter>
    <ComparisonLink />
    <CompareProductButton slug="rail" name="ریل" image="/media/rail.webp" />
  </MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'افزودن به مقایسه، ریل' }))
  result.unmount()

  render(<MemoryRouter><ComparisonLink /></MemoryRouter>)
  expect(screen.getByRole('button', { name: 'حذف ریل از فهرست مقایسه' }).querySelector('img')).toHaveAttribute('src', '/media/rail.webp')
  fireEvent.click(screen.getByRole('button', { name: 'پاک کردن فهرست مقایسه' }))
  expect(screen.queryByRole('button', { name: 'حذف ریل از فهرست مقایسه' })).toBeNull()
})
