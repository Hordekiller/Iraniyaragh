import type { MetadataRoute } from 'next'
import { STORE_NAME } from '../server/policy'

/** Installable home-screen web app metadata. Online storefront, no service worker or offline commerce cache. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: STORE_NAME,
    short_name: STORE_NAME,
    lang: 'fa',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f6f9',
    theme_color: '#101827',
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  }
}
