import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../index.css'
import { Storefront } from '../components/next/Storefront'
import { publicOrigin, STORE_NAME } from '../server/policy'
import { hasLiveBlog } from '../server/blog'
import { storefrontFooter } from '../server/storefront-footer'
import { analyticsRuntimeConfig } from '../components/analytics/analytics-policy'
import { AnalyticsTracker } from '../components/analytics/AnalyticsTracker'
import { SalesSourceTracker } from '../components/analytics/SalesSourceTracker'

// Show the server-rendered notice on first paint for new visitors. The
// preview is inert. Only AnalyticsTracker can accept a choice or load tags.
// CSSOM keeps React's hydration tree and saved choices unchanged.
const consentPreview = `try {
  if (!localStorage.getItem('iraniyaragh_analytics_consent')) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('[data-consent-preview]{display:block!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
} catch {}`

/** Relative asset URLs resolve against the configured canonical origin, never the request Host. */
function metadataBase(): URL | undefined {
  try { return new URL(publicOrigin()) } catch { return undefined }
}
const description = 'ایرانی یراق، فروشگاه تخصصی یراق‌آلات کابینت و ابزار؛ مشخصات کالا، قیمت و وضعیت موجودی، و سفارش ساخت درب با اندازهٔ دلخواه.'

export const metadata: Metadata = {
  metadataBase: metadataBase(),
  // No title template: page metadata already carries the brand suffix.
  title: `${STORE_NAME} — فروشگاه تخصصی یراق‌آلات کابینت و ابزار`,
  description,
  applicationName: STORE_NAME,
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: STORE_NAME, statusBarStyle: 'default' },
  // Next emits the standard mobile-web-app-capable tag. Older Safari also
  // understands the legacy Apple tag, which is useful before manifest support.
  other: { 'apple-mobile-web-app-capable': 'yes' },
  formatDetection: { telephone: false, address: false, email: false },
  openGraph: { type: 'website', locale: 'fa_IR', siteName: STORE_NAME },
  icons: { icon: [{ url: '/brand/favicon.ico', sizes: 'any', type: 'image/x-icon' }, { url: '/brand/favicon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/pwa/icon-180.png', sizes: '180x180', type: 'image/png' }] },
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#101827' }

export const dynamic = 'force-dynamic'
export default async function RootLayout({ children }: { children: ReactNode }) {
  const { funnel, measurementId, loadTag } = analyticsRuntimeConfig(process.env)
  const [hasBlog, footerSettings] = await Promise.all([hasLiveBlog(), storefrontFooter()])
  return <html lang="fa" dir="rtl"><head>
    {loadTag && <script dangerouslySetInnerHTML={{ __html: consentPreview }} />}
  </head><body data-analytics-funnel={funnel ? 'enabled' : undefined} data-analytics-measurement-id={funnel ? measurementId : undefined}><Storefront hasBlog={hasBlog} footerSettings={footerSettings} consentNotice={loadTag && <AnalyticsTracker funnel={funnel} />}>{children}</Storefront><SalesSourceTracker /></body></html>
}
