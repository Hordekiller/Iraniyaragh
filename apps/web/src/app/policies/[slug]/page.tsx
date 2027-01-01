import { IntroProvider } from '../../../components/legal/PublishedIntro'
import { notFound } from 'next/navigation'
import { PrivacyPage } from '../../../views/PrivacyPage'
import { TermsPage } from '../../../views/TermsPage'
import { JsonLd, breadcrumb, webpageJsonLd } from '../../../server/structured-data'
import { pageMetadata, resolvedPageSeo } from '../../../server/seo-pages'

const policies = {
  privacy: { title: 'حریم خصوصی', description: 'نحوهٔ استفاده از اطلاعات حساب، سبد خرید، نشانی و سفارش در ایرانی یراق.' },
  terms: { title: 'قوانین و شرایط فروش', description: 'اطلاعات خرید، پرداخت، ارسال و شرایط اعلام‌شدهٔ فروشنده در ایرانی یراق.' },
}
function policy(slug: string) { if (slug !== 'privacy' && slug !== 'terms') notFound(); return policies[slug] }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  // Existing policy text declares pending business rules; no approval is invented.
  return pageMetadata(slug, { ...policy(slug), path: `/policies/${slug}`, indexable: false })
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const info = policy(slug)
  const defaults = { ...info, path: `/policies/${slug}` }
  const seo = slug === 'privacy' ? { ...defaults, intro: null } : await resolvedPageSeo(slug, defaults)
  return <><JsonLd data={[webpageJsonLd(seo), breadcrumb([{ name: 'خانه', path: '/' }, { name: info.title, path: `/policies/${slug}` }])]} />{slug === 'privacy' ? <PrivacyPage /> : <IntroProvider value={seo.intro}><TermsPage /></IntroProvider>}</>
}
