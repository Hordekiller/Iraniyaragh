import { CategoriesPage } from '../../views/CategoriesPage'
import { categories } from '../../server/catalog'
import { JsonLd, breadcrumb } from '../../server/structured-data'
import { type SearchParams } from '../../server/policy'
import { pageMetadata } from '../../server/seo-pages'

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const items = await categories()
  return pageMetadata('categories', {
    title: 'دسته‌بندی کالاها',
    description: 'دسته‌بندی‌های ابزار و یراق‌آلات ایرانی یراق؛ جستجو میان دسته‌ها و دسترسی به زیر‌دسته‌ها و کالاها.',
    path: '/categories',
    indexable: items.length > 0 && Object.keys(await searchParams).length === 0,
  })
}

export default async function Page() {
  return <><JsonLd data={breadcrumb([{ name: 'خانه', path: '/' }, { name: 'دسته‌بندی کالاها', path: '/categories' }])} /><CategoriesPage initialCategories={await categories()} /></>
}
