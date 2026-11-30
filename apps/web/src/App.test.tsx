import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

let App: typeof import('./App')['default']

beforeAll(async () => {
  // All routes use the same catalog/auth contract. Load this module graph once:
  // resetting it between routes can race a pending React.lazy import with a new
  // CatalogContext identity after a slow initial render.
  vi.stubEnv('NEXT_PUBLIC_FIXTURE_AUTH', 'true')
  vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'true')
  App = (await import('./App')).default
})

afterAll(() => vi.unstubAllEnvs())

function mountAt(path: string) {
  window.history.pushState({}, '', path)
  render(React.createElement(App))
}

const routes: Array<[string, () => Promise<void> | void]> = [
  [
    '/',
    async () => {
      expect(
        await screen.findByLabelText('جستجو در محصولات'),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: /لولا و یراق کابینت/ }),
      ).toBeInTheDocument()
      expect(screen.getByRole('note')).toHaveTextContent('پیش‌نمایش دمو')
    },
  ],
  [
    '/categories',
    async () => {
      expect(await screen.findByRole('heading', { name: 'دسته‌بندی کالاها', level: 1 })).toBeInTheDocument()
      expect(await screen.findByRole('link', { name: 'ابزار برقی' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /دسته‌بندی‌ها/ })).toHaveAttribute('aria-current', 'page')
    },
  ],
  [
    '/categories/power-tools',
    async () => {
      expect(
        // The route is lazy-loaded with a delayed fixture catalog response.
        await screen.findByRole('heading', { name: 'ابزار برقی' }, { timeout: 5_000 }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/products/ronix-2210-hammer-drill',
    async () => {
      expect(
        // The fixture catalog answers after a delay; allow for a loaded test runner.
        await screen.findByRole('heading', { name: /رونیکس ۲۲۱۰/ }, { timeout: 5_000 }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/cart',
    async () => {
      expect(
        await screen.findByRole('heading', { name: 'سبد خرید شما خالی است' }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/checkout',
    async () => {
      expect(
        await screen.findByRole('heading', {
          name: 'برای ادامه خرید، شماره موبایل را تأیید کنید',
        }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/orders',
    async () => {
      expect(
        await screen.findByRole('heading', { name: /وارد شوید/ }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/orders/IR-9999-1',
    async () => {
      expect(
        await screen.findByRole('heading', {
          name: 'برای مشاهده سفارش وارد شوید',
        }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/payment/IR-9999-1',
    async () => {
      expect(
        await screen.findByRole('heading', {
          name: 'برای بررسی پرداخت وارد شوید',
        }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/bestsellers',
    async () => {
      expect(
        await screen.findByRole('heading', { name: 'پرفروش‌ترین‌ها' }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/search',
    async () => {
      expect(
        await screen.findByRole('heading', { name: 'از دسته‌بندی‌ها شروع کنید' }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/account',
    async () => {
      expect(
        await screen.findByRole('heading', { name: /وارد حساب کاربری شوید/ }),
      ).toBeInTheDocument()
    },
  ],
  [
    '/no-such-route',
    async () => {
      expect(
        await screen.findByRole('heading', { name: 'صفحه‌ای پیدا نشد' }),
      ).toBeInTheDocument()
    },
  ],
]

describe.each(routes)('App at %s', (_path, assert) => {
  afterEach(() => {
    window.history.pushState({}, '', '/')
  })

  it('serves the route through the storefront shell', async () => {
    mountAt(_path)
    await assert()
  })
})
