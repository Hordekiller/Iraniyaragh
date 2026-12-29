import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { guideForPath } from '../../lib/help-pages'
import { ROUTES } from '../../lib/routes'
import { AuthContext, type AuthContextValue } from '../../state/auth-context'
import { CartContext, type CartContextValue } from '../../state/cart-context'
import { ProjectListsPage } from '../../views/ProjectListsPage'
import { ProductAlertControls } from '../notifications/CommerceAlertControls'

function target(path: string, title: string) {
  const selector = guideForPath(path).items.find(item => item.title === title)?.target
  if (!selector) throw new Error('Missing help target for ' + title)
  return document.querySelector(selector)
}

function signedIn(data: unknown) {
  const read = vi.fn().mockResolvedValue({ data })
  return {
    state: { phase: 'authenticated' }, identityVersion: 1, restored: true,
    request: { forCurrentPrincipal: () => read },
  } as unknown as AuthContextValue
}

it('targets the duplicate action on a saved project and opens the name field', async () => {
  const auth = signedIn({ projects: [{ id: 'fixture-list', title: 'پروژهٔ نمونه', items: [] }] })
  const cart = { state: { owner: 'customer', phase: 'ready', cart: { lines: [] } } } as unknown as CartContextValue
  render(<MemoryRouter initialEntries={[ROUTES.projects]}><AuthContext.Provider value={auth}>
    <CartContext.Provider value={cart}><ProjectListsPage /></CartContext.Provider>
  </AuthContext.Provider></MemoryRouter>)
  const duplicate = await screen.findByRole('button', { name: 'تکثیر لیست' })
  expect(target(ROUTES.projects, 'تکثیر لیست')).toBe(duplicate)
  fireEvent.click(duplicate)
  expect(screen.getByRole('textbox', { name: 'نام لیست جدید' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'ایجاد نسخهٔ جدید' })).toBeDisabled()
})

it('only targets the stock alert when the selected variant qualifies', async () => {
  const auth = signedIn({ preferences: { watches: [], enabled: { stock: true, price: false } } })
  const controls = (outOfStock: boolean) => <AuthContext.Provider value={auth}>
    <ProductAlertControls variantId="fixture-variant" outOfStock={outOfStock} />
  </AuthContext.Provider>
  const view = render(controls(true))
  const stock = await screen.findByRole('button', { name: 'موجود شد خبرم کن' })
  const path = ROUTES.product('fixture')
  expect(target(path, 'اعلان قیمت و موجودی')).toContainElement(stock)
  view.rerender(controls(false))
  expect(target(path, 'اعلان قیمت و موجودی')).toBeNull()
})
