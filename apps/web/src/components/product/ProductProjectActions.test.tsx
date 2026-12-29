import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHelperEnabled, setHelperOpen } from '../../lib/help-tour-state'
import { AuthContext, type AuthContextValue } from '../../state/auth-context'
import { ProductProjectActions } from './ProductProjectActions'

const base = {
  id: 'existing', title: 'پروژه اول', version: 3, updatedAt: '2026-12-15T00:00:00Z',
  items: [{ variantId: 'old', quantity: 5, sku: 'A', title: 'ریل', productSlug: 'slide' }],
}
const desired = { variantId: 'hinge-16', quantity: 12, sku: 'B', title: 'لولا ۱۶ میل', productSlug: 'hinge' }

function mount(phase: 'authenticated' | 'anonymous', requestFn = vi.fn()) {
  const request = Object.assign(requestFn, { forCurrentPrincipal: () => requestFn })
  const open = vi.fn()
  render(<MemoryRouter><AuthContext.Provider value={{ state: { phase }, restored: true, request, identityVersion: 1, open } as unknown as AuthContextValue}>
    <ProductProjectActions productName="لولا" productSlug="hinge" variantId="hinge-16" quantity={12} hasGuide />
  </AuthContext.Provider></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'گزینه‌های محصول' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'افزودن به لیست خرید' }))
  return { requestFn, open }
}

const originals = ['showModal', 'close'].map(key => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, key))
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open') },
  })
})
afterEach(() => {
  cleanup()
  setHelperEnabled(null)
  setHelperOpen(false)
  for (const [index, key] of ['showModal', 'close'].entries()) {
    const original = originals[index]
    if (original) Object.defineProperty(HTMLDialogElement.prototype, key, original)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  }
})

describe('save an exact product variant in a project', () => {
  it('creates a named list without adding the item to the cart', async () => {
    const req = vi.fn().mockResolvedValueOnce({ data: { projects: [] } }).mockResolvedValueOnce({ data: { project: { ...base, title: 'کابینت', items: [desired] } } })
    setHelperEnabled(true)
    setHelperOpen(true)
    mount('authenticated', req)
    expect(screen.getByRole('list', { name: 'مراحل ذخیرهٔ این کالا' })).toHaveTextContent('ذخیره در لیست')
    fireEvent.change(await screen.findByLabelText('نام لیست جدید'), { target: { value: 'کابینت' } })
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره در لیست' }))
    expect(await screen.findByText('کالا در لیست «کابینت» ذخیره شد.')).toBeVisible()
    expect(req.mock.calls).toHaveLength(2)
    expect(req).toHaveBeenLastCalledWith('/api/v1/customers/me/projects/named', expect.objectContaining({
      method: 'POST', json: { title: 'کابینت', items: [{ variantId: 'hinge-16', quantity: 12 }] },
      headers: { 'Idempotency-Key': expect.stringMatching(/^project-item-/u) },
    }))
  })

  it('keeps other items and resends an ambiguous write with the same idempotency key', async () => {
    const req = vi.fn().mockResolvedValueOnce({ data: { projects: [base] } }).mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ data: { project: { ...base, version: 4, items: [...base.items, desired] } } })
    mount('authenticated', req)
    fireEvent.change(await screen.findByLabelText('انتخاب لیست'), { target: { value: 'existing' } })
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره در لیست' }))
    fireEvent.click(await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }))
    expect(await screen.findByText('کالا در لیست «پروژه اول» ذخیره شد.')).toBeVisible()
    const options = { method: 'PUT', json: { title: base.title, expectedVersion: 3,
      items: [{ variantId: 'old', quantity: 5 }, { variantId: 'hinge-16', quantity: 12 }] } }
    expect(req).toHaveBeenLastCalledWith('/api/v1/customers/me/projects/existing', expect.objectContaining(options))
    expect(req.mock.calls[2]).toEqual(req.mock.calls[1])
  })

  it('opens login for a guest and never reads or writes their project data', () => {
    const { requestFn, open } = mount('anonymous')
    expect(open).toHaveBeenCalledOnce()
    expect(requestFn).not.toHaveBeenCalled()
  })
})
