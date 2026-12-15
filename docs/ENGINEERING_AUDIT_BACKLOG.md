# بک‌لاگ ممیزی ایرانی یراق

تاریخ مبنا ۲۴ آذر ۱۴۰۵ (۲۰۲۶-۱۲-۱۵، تهران). مخاطب این سند Soli است.
مبنای بررسی کد [main در ریویژن 1db2c629](https://github.com/Hordekiller/Iraniyaragh/tree/1db2c629f60d4a15293c70b6ac0b3b9d4cca0ed7)
است. جزئیات خصوصی ممیزی و آمار خام در سند ثبت نمی‌شوند. اولویت P0 ترتیب
رسیدگی مهندسی است. فوریت عملیاتی مرجوعی را مالک پس از بررسی موارد بلاتکلیف
و مسیر واقعی پاسخ می‌سنجد. رخداد جاری پرداخت یا افت ترافیک از این ممیزی احراز نشده است.

## وضعیت تحویل

| کار | وضعیت | شواهد و مرحلهٔ بعد |
| --- | --- | --- |
| سیاست عمومی مرجوعی و لینک محصول K63، ریل آسیا و قفل اس‌ترک، [#617](https://github.com/Hordekiller/Iraniyaragh/pull/617) | **verified live** | طبق تحویل، انتشار با SHA کامل `1db2c629f60d4a15293c70b6ac0b3b9d4cca0ed7`، ۱۶ مسیر از مبدأ و عمومی، ۳۰۸ رازی و بازیابی آزمودهٔ بکاپ تأیید شده‌اند. [main CI 49544742233](https://github.com/Hordekiller/Iraniyaragh/actions/runs/49544742233) attempt 1 روی همین SHA موفق است. در این ممیزی صفحات عمومی و `merchantReturnLink` در خانه هم خوانده شدند. گردش‌کار مرجوعی در ردیف P0 آمده است. |
| لینک دسته‌ها به راهنما، [#616](https://github.com/Hordekiller/Iraniyaragh/pull/616) | **verified live** | انتشار قبلی طبق تحویل. لینک‌های موجود مبنای توسعهٔ خوشه‌های محتوا هستند. |
| OTP وب و اپ، [#613](https://github.com/Hordekiller/Iraniyaragh/pull/613) | **verified live** | انتشار و دریافت SMS در هر دو ورودی طبق تأیید کاربر. در این ممیزی SMS جدید درخواست نشد. |
| برگشت پرداخت اندروید و تغییرات وب، [#611](https://github.com/Hordekiller/Iraniyaragh/pull/611) | **merged not verified** | ادغام وب ثبت شده است. پذیرش زندهٔ برگشت درگاه و نشست اپ در ردیف اندروید است. سلامت پرداخت وب طبق گزارش کاربر مبنای مقایسه است. |
| API کاتالوگ ترب، [#618](https://github.com/Hordekiller/Iraniyaragh/pull/618) | **open** | Draft با head `66e37be3303d1ef7311f38bce443a45852484780`، [CI attempt 1](https://github.com/Hordekiller/Iraniyaragh/actions/runs/49574001434) موفق. پذیرش فروشنده در [#622](https://github.com/Hordekiller/Iraniyaragh/issues/622). |
| چت بله با دو اپراتور، [#619](https://github.com/Hordekiller/Iraniyaragh/pull/619) | **open** | Draft با head `00228cbcc589269415668c50cb13b0e5ef93303c`، [CI attempt 1](https://github.com/Hordekiller/Iraniyaragh/actions/runs/49573927185) موفق. پذیرش staging در [#623](https://github.com/Hordekiller/Iraniyaragh/issues/623). [#615](https://github.com/Hordekiller/Iraniyaragh/pull/615) مسیر یافتن پشتیبانی در حساب است. |
| بازطراحی انتشار، [#614](https://github.com/Hordekiller/Iraniyaragh/pull/614) | **paused · P0** | اجرا به تصمیم مالک متوقف است. معیار ازسرگیری در همین سند. |
| اپ اندروید، [PR #1](https://github.com/Maddyrampant/iranivaragh-android/pull/1) | **open** | Draft با head `37a171012a64abe81bd5d07ec3a21e9fa5dcb917`، [Android CI attempt 2](https://github.com/Maddyrampant/iranivaragh-android/actions/runs/49205441279) موفق. پوشش CI شامل Lint و emulator و خروجی بدون امضاست. APK امضاشده، App Links در نسخهٔ امضاشده و تحویل فروشگاهی احراز نشده‌اند. |

## P0 · کار مهندسی وب

- **مرجوعی سفارش ارسالی — open.** [Issue #348 و معیار پذیرش](https://github.com/Hordekiller/Iraniyaragh/issues/348#issuecomment-7744987512) جای پیگیری است.
  [سرویس](../apps/api/src/modules/returns/returns.service.ts) پس از گیت‌های مقدماتی برای
  روش دارای طبقه‌بندی `DELIVERY`، دلیل `DELIVERY_NOT_ELIGIBLE` و مهلت خالی
  می‌دهد. [پنل](../apps/admin/src/components/returns/OrderReturnsPanel.tsx) ایجاد
  ثبت را به eligibility منوط می‌کند. مسیر دستی زنده نامعلوم تا احراز.
  ماتریس انصراف، عیب/مغایرت، گارانتی و سفارش سفارشی با مالک و با توجه به
  [راهنمای منتشرشده](https://iraniyaragh.com/help/returns-support) تأیید شود.
  مسیر حضوری و مهلت آن حفظ شود. مدرک خروج staging شامل تصمیم‌های ماتریس،
  نقش‌ها، تاریخچهٔ گذار وضعیت، تکرار همزمان و تطبیق ثبت انبار و استرداد است.
- **سنجش ورودی ارگانیک — open.** [#620](https://github.com/Hordekiller/Iraniyaragh/issues/620).
  ورودی عمومی واقعی را با رضایت opt-in، referrer محدود به origin و payload
  بدون دادهٔ شخصی در property مجاز و DebugView یا Realtime بررسی کنید. قبل
  از رضایت، بعد از رد/لغو و روی مسیر خصوصی باید صفر page view باشد.
  نشست GA4 و کلیک Search Console را جداگانه با بازه، timezone و landing page
  تطبیق داده و دلیل اختلاف تاریخی را تنها پس از گردآوری شواهد بنویسید.
- **قیف تجارت الکترونیکی — open.** [#621](https://github.com/Hordekiller/Iraniyaragh/issues/621).
  قرارداد `view_item`، `begin_checkout` و `purchase` رضایت‌محور را تعریف
  کنید. خرید یک‌بار و پس از وضعیت پرداخت تأییدشدهٔ سرور، با مبلغ/ارز snapshot،
  شناسهٔ غیرشخصی و dedup در retry، refresh و callback تکراری ثبت شود.
  پذیرش در sandbox و DebugView یا شواهد قبلی مجاز انجام شود. [#597](https://github.com/Hordekiller/Iraniyaragh/pull/597)
  گزارش داخلی فروش تأییدشده بر اساس منبع checkout را پیگیری می‌کند.
- **انتشار قابل اتکا — paused.** در [#614](https://github.com/Hordekiller/Iraniyaragh/pull/614)
  پس از اجازهٔ مالک، race انتشار روی push هم‌زمان با CI و rerun هر workflow
  بررسی شود. معیار قبولی فقط آخرین attempt موفق برای مجموعهٔ الزامی CI روی
  SHA کامل همان main است. Cancelled، skipped، شکست و rerun در جریان نباید
  مجوز ساخت/انتشار بدهند. ارتباط SHA→digest تغییرناپذیر و provenance ثبت و
  درست پیش از انتشار دوباره اعتبارسنجی شود. سناریوی CI قدیمی موفق با attempt
  جدید ناموفق، pushهای متوالی، دو publisher همزمان و تغییر main وسط انتشار
  باید گیت قطعی داشته باشند. در rollback به digest تأییدشدهٔ قبلی برگردید و
  سازگاری migration، بازیابی آزموده و readiness را بررسی کنید. تا رفع توقف،
  همین PR محل کار و وضعیت باقی می‌ماند.

## P1 · وب و پذیرش‌های وابسته

| کار | وضعیت | دامنه و معیار پذیرش |
| --- | --- | --- |
| باگ‌های ریدایرکت و ۴۰۴ که ابزار پنل پوشش نمی‌دهد | **open** · [#624](https://github.com/Hordekiller/Iraniyaragh/issues/624) | ورود به صف توسعه مستلزم ثبت مقصد هم‌نیت تأییدشده و شواهد محدودیت پنل یا باگ routing است. رفتار [#591](https://github.com/Hordekiller/Iraniyaragh/pull/591) و قرارداد [#126](https://github.com/Hordekiller/Iraniyaragh/issues/126) را حفظ کنید. پذیرش با GET، یک 308/301 مستقیم، مقصد ۲۰۰ با canonical خودارجاع، عضویت درست sitemap و حفظ variant معتبر. برای URL بی‌معادل، ۴۰۴ صحیح است. |
| خزش کامل و پایداری sitemap | **open** · [#129](https://github.com/Hordekiller/Iraniyaragh/issues/129) و [#123](https://github.com/Hordekiller/Iraniyaragh/issues/123) | پس از انتشارهای مؤثر روی کشف، همهٔ shardها و `loc`ها را برای HTTP، canonical، noindex، تکرار و URL خصوصی بررسی کنید. برای تغییر slug، publish/archive و ابطال cache آزمون تکرارپذیر داشته باشید. URL Inspection و Google-selected canonical شاهد مستقل‌اند. |
| عملکرد دسته‌های پایه، چسب و ریل | **open** · [#123](https://github.com/Hordekiller/Iraniyaragh/issues/123) | سه URL `/categories/cabinet-legs`، `/categories/adhesives` و `/categories/drawer-slides` را پس از انتشار در Lighthouse موبایل حداقل سه‌بار با شرایط ثابت بسنجید. میانه و عنصر LCP، زمان پاسخ و waterfall تصویر/فونت را ثبت کنید. CWV میدانی را در CrUX یا Search Console با p75 و بازهٔ خودش و در سطح URL یا origin گزارش کنید. کمبود داده باید ثبت شود. بودجه و مقایسهٔ قبل/بعد را پیش از اصلاح تصویب کنید. |
| ساختار هزینه و زمان ارسال | **queued** · [#127](https://github.com/Hordekiller/Iraniyaragh/issues/127) | ابتدا سیاست واقعی عمومی و منطبق با checkout برای روش، منطقه، تعرفه و بازهٔ ارسال تأیید شود. `OfferShippingDetails` را فقط از مقادیر تأییدشده تولید کنید. موارد بدون قرارداد کافی باید بدون این فیلد بمانند. تطبیق نمونه‌ها با checkout و اعتبارسنجی JSON-LD قبل از انتشار. حذف projection جدید راه برگشت است. |
| پلاک محصول فاقد تصویر و ایزوله‌بودن fixture | **open** · [#625](https://github.com/Hordekiller/Iraniyaragh/issues/625) | mapper و گالری به `/images/tool1.jpg` fallback دارند. پلاک خنثی و قابل‌فهم، و حفظ تصاویر واقعی READY. نبود fixture در SSR، جست‌وجو، کاتالوگ، sitemap و export را با شواهد قابل تکرار بررسی کنید. نشت زنده احراز نشده است. |
| پذیرش کاتالوگ ترب | **queued** · [#622](https://github.com/Hordekiller/Iraniyaragh/issues/622) | بعد از [#618](https://github.com/Hordekiller/Iraniyaragh/pull/618)، انطباق v3 و تأیید فروشنده با نمونهٔ محصولات عمومی و خروجی بدون سفارش/PII. |
| پذیرش بله | **queued** · [#623](https://github.com/Hordekiller/Iraniyaragh/issues/623) | بعد از [#619](https://github.com/Hordekiller/Iraniyaragh/pull/619)، پیش‌فرض خاموش، جفت‌کردن امن هر اپراتور و آزمون دو گفت‌وگوی مصنوعی همزمان در staging. اطلاعات مشتری در سایت بماند. |
| تجربهٔ محصول، لیست خرید نام‌دار و قیمت پلکانی | **queued** | بعد از دو پیش‌نویس ترب و بله. طرح تخصصی صفحه محصول را با [#604](https://github.com/Hordekiller/Iraniyaragh/pull/604) تطبیق دهید. لیست نام‌دار [#596](https://github.com/Hordekiller/Iraniyaragh/pull/596) و تکثیر لیست [#605](https://github.com/Hordekiller/Iraniyaragh/pull/605) را بازاستفاده کنید. برای [#595](https://github.com/Hordekiller/Iraniyaragh/pull/595) قیمت و پله‌ها از quote زندهٔ سرور، متناسب با variant و تعداد، در نوار خرید دیده شوند. منوی موبایل ثابت بماند. پذیرش شامل تعدادهای مرزی، تغییر variant، قیمت قدیمی، وضعیت خطا و عدم رگرسیون سبد/ناوبری است. |

### شواهد خواندنی عمومی

- `/help/returns-support` و `/policies/terms` پاسخ ۲۰۰ با canonical
  خودارجاع داشتند. صفحهٔ خانه `merchantReturnLink` داشت.
- GET بدون دنبال‌کردن ریدایرکت برای `/products/gray-duct-tape` پاسخ ۴۰۴،
  بدون Location و بدون canonical بود. در sitemap دیده نشد. مقصد معادل نامعلوم است.
- `/brands/verno` پاسخ ۲۰۰، بدون Location و با canonical خودارجاع داشت
  و در shard برندها بود. `/brands/ورنو` پاسخ ۴۰۴ داد. Google URL
  Inspection انجام نشده و وضعیت Indexed نامعلوم است.
- [sitemap index](https://iraniyaragh.com/sitemap.xml) و پنج shard پاسخ
  ۲۰۰ دادند. همهٔ ۲۹۷ نشانی یکتا، شامل ۱۸۲ صفحه و ۱۱۵ تصویر، با GET
  مستقیم ۲۰۰ دادند. ۱۸۲ صفحه canonical خودارجاع داشتند و دستور noindex
  در HTML یا هدر آن‌ها دیده نشد. این مشاهده وضعیت خزش آن لحظه است. برای
  فهرست ۴۰۴های تاریخی از منبع جداگانه استفاده کنید.

## عملیات پنل · ops

- **P0.** مالک فرآیند واقعی مرجوعی ارسالی و مسیر پاسخ‌گویی تیم را احراز کند،
  ماتریس تصمیم را تصویب کند و مدارک پذیرش را در محل مجاز نگهداری کند.
- **P1.** فهرست آدرس‌های تاریخی را با تاریخ و منبع بسازید و اختلاف نمونه‌ها
  را پیش از اعلام تعداد برطرف کنید. برای هر slug، مالکیت URL، معادل دقیق و اثر
  روی پیوندهای داخلی را بررسی کنید. تغییرات قابل انجام از ویرایشگر slug کالا با
  امکانات #591 مستقیماً از پنل انجام می‌شوند. پذیرش با GET، Location، canonical
  و عضویت درست sitemap ثبت شود. فقط محدودیت مستند مسیر یا باگ فنی به #624 ارجاع می‌شود.
- **P2.** عنوان SEO، توضیح متا و فیلدهای اشتراک‌گذاریِ موجود برای کالا، دسته،
  برند و صفحه‌های ثابت را از [مدیریت SEO در پنل](SEO_MANAGER.md) و
  متادیتا و پیوندهای قابل ویرایش بلاگ را از ویرایشگر بلاگ مدیریت کنید.
  توضیح دسته و سایر متن‌های قابل ویرایش از همان فرم محتوای پنل اصلاح می‌شوند.
  عنوان فارسی را از نظر خوانایی و عرض مرور کنید. برای اصلاح گروهی، ابتدا
  preview و محتوای فعلی را بررسی کنید و فقط تغییرات تأییدشده را اعمال کنید.
  معیار تحویل، بازبینی خروجی HTML عمومی پس از اعمال است. این کارها در صف عملیات
  پنل می‌مانند. canonical، indexability، sitemap و schema مشترک زمانی کار کدند
  که باگ رفتار مسیر یا نیاز به تغییر قرارداد فنی ثبت شده باشد.

## عملیات سئو و محتوا · P2 · ops

پیگیری در [epic موجود #122](https://github.com/Hordekiller/Iraniyaragh/issues/122)
و [طرح کشف سایت](SEO_GEO_AI_DISCOVERY_PLAN.md).

- [ ] بر پایهٔ [#590](https://github.com/Hordekiller/Iraniyaragh/pull/590)، #616 و #617
  پیوندهای مفید دسته، کالا و راهنما را با مقصد ۲۰۰، canonical و متن پیوند
  مرتبط در محتوای قابل ویرایش پنل گسترش دهید. پیوندهای وابسته به تغییر قالب
  فقط با ثبت محدودیت پنل وارد صف توسعه می‌شوند.
- [ ] برای دسته‌ها توضیح بر اساس تصمیم خرید و انتخاب کاربردی تدوین کنید.
  صفحات فرصت‌دار را با query، intent، عرض عنوان فارسی و دادهٔ مجاز اولویت‌بندی کنید.
- [ ] رقبای ایران، کلیدواژه‌های فارسی و فرصت بک‌لینک را پژوهش کنید و برای
  هر یافته منبع و تاریخ ثبت کنید. تماس و outreach خارج از این ممیزی است.
- [ ] برای GEO/AEO پاسخ‌های فارسی با منبع معتبر، توضیح کاربرد، محدودیت و
  تاریخ بازبینی تهیه کنید. پذیرش شامل صحت ادعا، پیوند سالم و قابلیت خزش
  صفحه است. شاخص رتبه یا استناد پس از انتشار و جداگانه سنجیده می‌شود.

## اندروید · queued بعد از وب

پذیرش بومی در [PR #1](https://github.com/Maddyrampant/iranivaragh-android/pull/1)
پیگیری می‌شود. در نسخه‌ای همسان با قرارداد وب، رنگ سبز و ناوبری تأییدشده
را حفظ کنید و تغییر بصری را به رنگ برند محدود کنید. گزارش خطای انتخاب مشکی
و محاسبه variant سفید را با شناسه، قیمت، تعداد و subtotal یکسان در صفحه
محصول، سبد و checkout بازتولید کنید. آدرس و ویرایش آن، نشست واقعی مشتری،
برگشت درگاه در cold/warm start، سفارش و فاکتور، عدم درخواست ورود دوباره در
نشست معتبر و نبود دادهٔ جعلی را در پذیرش تست کنید. از sandbox یا شواهد
قبلی مجاز استفاده کنید. حالت‌های پرداخت ناموفق/نامشخص باید همان وضعیت سرور
را نشان دهند. سطح پذیرش وب و اپ جداگانه ثبت می‌شود. کار این دوره مستندسازی
است و انتشار Myket، امضا و خرید واقعی در آن جای ندارند.
