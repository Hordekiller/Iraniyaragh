import { PrivateJourney } from '../../components/next/PrivateJourney'
import { absolute, type SearchParams } from '../../server/policy'
import { pageMetadata } from '../../server/seo-pages'
import { JsonLd, breadcrumb } from '../../server/structured-data'
import { ROUTES } from '../../lib/routes'
import Link from 'next/link'

const title = 'سفارش آنلاین درب دکوفیکس'
const description = 'انتخاب مدل، متریال و ابعاد سفارشی؛ تأیید قیمت، پرداخت مبلغ نهایی و پیگیری ساخت در ایرانی یراق.'
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) { return pageMetadata('custom-doors', { title, description, path: ROUTES.customDoors, indexable: Object.keys(await searchParams).length === 0 }) }

/** Published conditions only; stays in the HTML after the configurator hydrates. */
function Intro() {
  return <section className="mx-auto max-w-3xl px-4 py-12" aria-labelledby="custom-door-intro-title">
    <h1 id="custom-door-intro-title" className="text-2xl font-black leading-relaxed md:text-3xl">{title}</h1>
    <p className="mt-4 text-sm leading-8">برای سفارش درب دکوفیکس یا فریم‌لس، مدل و متریال منتشرشده در فرم را انتخاب کنید و عرض و ارتفاع هر درب را وارد کنید. گزینه‌های قابل سفارش با توجه به کاتالوگ تأییدشده نمایش داده می‌شوند.</p>
    <h2 className="mt-8 text-xl font-bold">اندازه‌گیری و انتخاب</h2>
    <p className="mt-3 text-sm leading-8">پیش از ثبت، عرض و ارتفاع موردنظر را اندازه بگیرید و واحد نمایش‌داده‌شده در فرم را بررسی کنید. برای چند درب با اندازه یا متریال متفاوت، هر مورد را جداگانه به سفارش اضافه کنید. فرم، گزینه‌های سازگار پروفیل، دستگیره و محل گازور یا لولا را نشان می‌دهد.</p>
    <h2 className="mt-8 text-xl font-bold">قیمت و مراحل سفارش</h2>
    <p className="mt-3 text-sm leading-8">پیش‌نمایش مبلغ از مدل، متریال، ابعاد، تعداد و قواعد قیمت‌گذاری ثبت‌شده محاسبه می‌شود. پس از ثبت، مشخصات و مبلغ نهایی بررسی و تأیید می‌شوند؛ پرداخت مبلغ نهایی طبق وضعیت سفارش انجام می‌شود. مراحل سفارش و ساخت را از حساب کاربری پیگیری کنید.</p>
    <h2 className="mt-8 text-xl font-bold">پرسش‌های رایج</h2>
    <dl className="mt-3 space-y-4 text-sm leading-8">
      <div><dt className="font-bold">چه مدل‌ها و متریال‌هایی قابل سفارش‌اند؟</dt><dd>فقط مدل‌ها و متریال‌های منتشرشده و سازگار در فرم سفارش نمایش داده می‌شوند.</dd></div>
      <div><dt className="font-bold">آیا مبلغ پیش‌نمایش قطعی است؟</dt><dd>خیر. مشخصات و مبلغ نهایی پیش از پرداخت تأیید می‌شوند.</dd></div>
      <div><dt className="font-bold">آیا می‌توان چند درب سفارش داد؟</dt><dd>بله، هر درب را با ابعاد و گزینه‌های خودش به همان سفارش اضافه کنید.</dd></div>
    </dl>
    <nav aria-label="راهنمای خرید" className="mt-7 flex flex-wrap gap-4 text-sm underline"><Link href="/shop">فروشگاه</Link><Link href="/categories">دسته‌بندی یراق‌آلات</Link><Link href="/help">راهنمای خرید و سفارش</Link></nav>
  </section>
}
export default function Page() {
  return <>
    <JsonLd data={[breadcrumb([{ name: 'خانه', path: '/' }, { name: title, path: ROUTES.customDoors }]), { '@context': 'https://schema.org', '@type': 'WebPage', '@id': absolute(`${ROUTES.customDoors}#webpage`), url: absolute(ROUTES.customDoors), name: title, description, inLanguage: 'fa-IR', isPartOf: { '@id': absolute('/#website') } }]} />
    <Intro />
    <PrivateJourney />
  </>
}
