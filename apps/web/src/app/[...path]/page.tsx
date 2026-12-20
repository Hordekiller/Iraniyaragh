import { appPaymentReturnHref } from '../../lib/android-payment-link'
import { androidPaymentReturnEnabled } from '../../server/android-payment-return'
import { isProductionDiscovery } from '../../server/policy'
import { notFound } from 'next/navigation'
import { PrivateJourney } from '../../components/next/PrivateJourney'
import { isPrivateJourneyPath } from '../../lib/private-journey-path'
import { privateJourneyTitle } from '../../lib/private-journey-title'
export async function generateMetadata({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params
  return { title: `${privateJourneyTitle(path)} | ایرانی یراق`, robots: { index: false, follow: isProductionDiscovery() } }
}
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params
  if (!isPrivateJourneyPath(path)) notFound()
  const isPaymentResult = path.length === 3 && path[0] === 'payment' && path[2] === 'result'
  const isDoorDetail = path.length === 3 && path[0] === 'account' && path[1] === 'custom-doors'
  const androidReturnEnabled = (isPaymentResult || isDoorDetail) && androidPaymentReturnEnabled()
  const href = androidReturnEnabled ? appPaymentReturnHref(isDoorDetail ? path[2] : path[1]) : null
  const intro = href ? <div className="mx-auto max-w-[620px] space-y-3 px-4 py-8">
    <a className="font-bold underline" href={href} referrerPolicy="no-referrer">بازگشت به اپ</a>
    <output className="block">در حال بارگذاری صفحهٔ بررسی وضعیت…</output>
  </div> : undefined
  return <PrivateJourney intro={intro} androidReturnEnabled={androidReturnEnabled} />
}
