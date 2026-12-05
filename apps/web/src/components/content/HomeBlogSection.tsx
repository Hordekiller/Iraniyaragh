import { Link } from 'react-router-dom'
import { ArrowLeft, BookOpen } from 'lucide-react'
import type { BlogPublicSummary } from '@iranyaragh/contracts'
import { ROUTES } from '../../lib/routes'

export function HomeBlogSection({ posts }: { posts: readonly BlogPublicSummary[] }) {
  if (!posts.length) return null

  return <section aria-labelledby="home-content-title" className="mx-auto mt-6 max-w-[1280px] px-4 lg:px-6">
    <div className="rounded-2xl border border-orange-100 bg-orange-50 p-5 lg:p-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="home-content-title" className="flex items-center gap-2 text-xl font-black text-slate-900">
          <BookOpen size={22} aria-hidden="true" className="shrink-0 text-orange-800" /> محتوا و راهنماها
        </h2>
        <Link to={ROUTES.blog} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-orange-900 hover:bg-orange-100 focus-visible:outline-2">
          مشاهدهٔ مقالات و راهنماها <ArrowLeft size={18} aria-hidden="true" />
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {posts.slice(0, 3).map(post => {
          const cover = post.cardCover ?? post.cover
          return <article key={post.slug} className="overflow-hidden rounded-xl border border-orange-100 bg-white">
            {cover && <img src={cover.url} width={cover.width} height={cover.height} alt={cover.alt}
              loading="lazy" decoding="async" className="aspect-[3/2] w-full object-cover" />}
            <div className="p-4">
              <h3 className="text-base font-black leading-7 text-slate-900">
                <Link to={`/blog/${encodeURIComponent(post.slug)}`} className="hover:text-orange-800 focus-visible:underline">{post.title}</Link>
              </h3>
              <p className="mt-2 line-clamp-2 text-sm leading-7 text-slate-700">{post.excerpt}</p>
            </div>
          </article>
        })}
      </div>
    </div>
  </section>
}
