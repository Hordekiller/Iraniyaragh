# Editorial Web Stories pilot

This feature is a **separate, review-only draft stacked on the integrated release**, not part of that release. No data is seeded and no live story is published.

## Source of truth and publication

Use **تنظیمات ← استوری و هایلایت فروشگاه**. A regular Highlight still behaves exactly as before. Select «انتخاب برای انتشار Web Story» only for educational content after reviewing the actual media, copyright/permission, caption accuracy, completeness and narrative. The existing settings.manage + fresh staff MFA, version, retry key, audit and shared READY-media locking apply; no new media store or publishing worker is needed. Editing substantive content in the editor clears review attestations. The same group ID is the stable canonical URL, so do not delete/recreate a group to edit it.

The optional editorial field is stored with the existing versioned JSON; old groups omit it. The API's WEB_STORIES_ENABLED is false by default; this is independent of HIGHLIGHT_VIDEO_ENABLED. The feature flag alone never publishes a draft. The public projection requires a live enabled group in its existing publication window, affirmative rights/editorial review, 3–8 distinct concise captions, matching portrait image cover/first slide, at most one contextual internal CTA, all READY media, actual measured portrait JPEG poster (3:4; tolerance only for integer pixel rounding; min 640×853), and matching verified same-origin rendition URLs. Pictures and silent processed video are supported; audio-bearing videos are intentionally not eligible for this pilot until timed caption/transcript data can be verified. They remain usable in ordinary Highlights. Do not stretch/crop unverified source assets or use stock placeholders to imply actual products.

The standalone /stories/{groupId} route uses one self-canonical AMP HTML document, Persian RTL text and actual brand mark (the existing 192×192 favicon composited on opaque white, not a new identity). No React shell, analytics, tracking, cookies or external merchant service. The only remote runtime exception is the exact official AMP scripts on the story renderer and its route-local CSP; homepage links are plain anchors, not prefetched. The public sitemap's existing pages-home shard includes only current eligible stories in production when enabled, and the homepage adds ordinary visible links. Disabled, draft, expired, unpublished, unavailable media or missing groups are not listed and return 404/noindex; upstream failure returns 503/noindex. Query aliases redirect to the exact canonical route. All story documents use no-store. No claim of Google indexing or Discover appearance.

The official [Enable Web Stories](https://developers.google.com/search/docs/appearance/enable-web-stories), [content policies](https://developers.google.com/search/docs/appearance/web-stories-content-policy), and [AMP story specification](https://amp.dev/documentation/components/amp-story/) require valid AMP, a genuine poster/logo, original/licensed content, a complete narrative, and a limited commercial component. Search availability is not a guarantee; Discover appearance varies. The pinned official validator is fetched and integrity-checked in SEO Contract; a publisher-side validator rotation fails closed until verified checksum review. No invented rate, dimensions, product attribute or link is used.

Before production activation: merge/deploy the already separate integrated release, review this follow-on code/CI independently, confirm public media/proxy topology and actual AMP CDN reachability from Iranian mobile networks, and use real licensed media. If the AMP runtime is inaccessible, retain ordinary Highlights as first-party fallback in the homepage and do not activate the pilot until the intended browsing experience is verified. Revalidate an actual public story URL with the official tool and Search Console after deployment; not a CI substitute.

## Five editorial drafts (not seeded or published)
Each item is three or four pages. The cover must be the first real matching gallery image at 3:4, no fabricated photograph, claims of stock or measured product dimensions.

### 1. اندازه گیری ریل کشو
- عکس اول: نمای واضح کشو و ریل موجود. «قبل از خرید، نوع ریل فعلی را مشخص کنید؛ ریل ساچمه‌ای، زیرکشو و مدل‌های دیگر شرایط نصب یکسانی ندارند.»
- عکس دوم: اندازه گیری ریل موجود. «طول ریل و عمق داخلی بدنه را اندازه بگیرید؛ فقط از طول نمای بیرونی کشو نتیجه نگیرید.»
- عکس سوم: محل پیچ و فاصله جانبی. «فضای نصب و الگوی پیچ را با دستور سازنده ریل جدید مقایسه کنید.»
- عکس چهارم: کشوی خالی و تراز. «پیش از بستن نهایی پیچ‌ها حرکت کشو را مطابق دستور سازنده بررسی کنید.»
- پیوند اختیاری بعد از متن کامل: دسته ریل کشو، فقط در صورت وجود واقعی URL.

### 2. انتخاب لولای سازگار
- عکس اول: لولای فعلی روی درب. «نوع نصب درب را مشخص کنید؛ روکار، نیمه‌روکار یا توکار به یک لولا نیاز ندارند.»
- عکس دوم: کاسه و پایه لولا. «قطر کاسه، محل پیچ‌ها و پایه را بر اساس اندازه واقعی و سری سازنده بررسی کنید.»
- عکس سوم: درب مهارشده. «برای تعویض، درب را مهار کنید و از همان الگوی سازگار استفاده کنید؛ ورق ترک‌خورده نیاز به بررسی جداگانه دارد.»

### 3. انتخاب جک گازی کابینت
- عکس اول: درب بالارونده مهارشده. «وزن، ارتفاع و نوع درب و محل نصب را قبل از انتخاب جک مشخص کنید.»
- عکس دوم: نوشته مشخصات جک موجود. «نیروی جک، طول و آرایش نصب باید با راهنمای همان سازنده و مشخصات درب تطبیق داشته باشد.»
- عکس سوم: نقاط نصب روی بدنه. «جک را زیر بار باز نکنید؛ درب را مهار کنید و فاصله‌های نصب مجاز را از راهنمای سازنده بگیرید.»

### 4. تشخیص خرابی پایه و کلیپس پاخور
- عکس اول: پاخور قابل جداسازی. «ابتدا مشخص کنید مشکل از اتصال پاخور است یا از خود پایه؛ پایه وظیفه تحمل بار دارد و کلیپس برای اتصال پاخور است.»
- عکس دوم: کلیپس جداشده کنار پایه سازگار. «کد، شکل اتصال و ابعاد واقعی را تطبیق دهید؛ ظاهر مشابه به معنی سازگاری قطعی نیست.»
- عکس سوم: کابینت مهارشده و بدون بار روی پایه آسیب دیده. «پایه زیر بار باز نشود. اگر بدنه یا کف سست است، تعمیر ایمن را به فرد متخصص بسپارید.»

### 5. انتخاب گونیا و خار طبقه
- عکس اول: قطعات سازگار و اتصال عمود. «گونیا برای اتصال مناسب قطعات کاربرد دارد؛ از ظاهر یا تعداد پیچ، ظرفیت باربری نتیجه نگیرید.»
- عکس دوم: جای پیچ و ضخامت قطعه. «ابعاد، قطر سوراخ و نوع پیچ را با قطعه مورد استفاده و اطلاعات سازنده تطبیق دهید.»
- عکس سوم: خار و طبقه خالی. «نوع نگهدارنده، نحوه نصب و ظرفیت تأییدشده سازنده را بررسی کنید؛ طبقه بدون مهار مناسب بارگذاری نشود.»
