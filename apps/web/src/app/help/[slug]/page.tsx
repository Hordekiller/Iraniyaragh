import { IntroProvider } from '../../../components/legal/PublishedIntro'
import { notFound } from 'next/navigation'
import { HelpTopicPage } from '../../../views/HelpPage'
import { publishedHelpTopics } from '../../../server/help-editorial'
import { helpTopic } from '../../../lib/help-content'
import { type SearchParams } from '../../../server/policy'
import { pageMetadata, resolvedPageSeo } from '../../../server/seo-pages'
import { JsonLd, breadcrumb, webpageJsonLd } from '../../../server/structured-data'

export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> }) {
  const { slug } = await params
  if (!helpTopic(slug)) notFound()
  const topic = (await publishedHelpTopics()).find(item => item.slug === slug)!
  return pageMetadata(`help-${slug}`, { title: `راهنما: ${topic.title}`, description: topic.summary, path: `/help/${slug}`, indexable: Object.keys(await searchParams).length === 0 })
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  if (!helpTopic(slug)) notFound()
  const editorialTopics = await publishedHelpTopics()
  const topic = editorialTopics.find(item => item.slug === slug)!
  const seo = await resolvedPageSeo(`help-${slug}`, { title: `راهنما: ${topic.title}`, description: topic.summary, path: `/help/${slug}` })
  return <><JsonLd data={[webpageJsonLd(seo), breadcrumb([{ name: 'خانه', path: '/' }, { name: 'مرکز راهنمای مشتری', path: '/help' }, { name: topic.title, path: `/help/${slug}` }])]} /><IntroProvider value={['find-products','compare-wishlist'].includes(slug) ? null : seo.intro}><HelpTopicPage slug={slug} editorialTopics={editorialTopics} /></IntroProvider></>
}
