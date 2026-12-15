import Link from 'next/link'

const productBuyingGuides = new Map([
  ['kolity-k63-soft-close-overlay-hinge', {
    href: '/blog/how-to-choose-soft-close-cabinet-hinges',
    label: 'راهنمای انتخاب لولا آرام‌بند کابینت',
  }],
  ['asia-ball-bearing-drawer-slide', {
    href: '/blog/drawer-slide-measuring-guide',
    label: 'روش اندازه‌گیری ریل کشو پیش از خرید',
  }],
  ['s-turk-cabinet-lock', {
    href: '/blog/replace-cabinet-drawer-lock',
    label: 'روش تعویض قفل کمد و کشو',
  }],
])

export function ProductBuyingGuide({ slug }: { slug: string }) {
  const guide = productBuyingGuides.get(slug)
  if (!guide) return null

  return <section aria-labelledby="product-buying-guide" className="mx-auto max-w-[1280px] px-4 pb-8 lg:px-6">
    <h2 id="product-buying-guide" className="mb-2 text-lg font-black text-slate-900">راهنمای انتخاب و نصب</h2>
    <Link href={guide.href} prefetch={false} className="font-semibold text-blue-800 underline underline-offset-4">{guide.label}</Link>
  </section>
}
