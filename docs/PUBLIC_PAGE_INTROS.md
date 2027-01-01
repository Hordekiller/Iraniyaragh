# ویرایش معرفی صفحه‌های عمومی

در پنل مدیریت، «تنظیمات ← متن صفحه‌های عمومی» را باز کنید
(`/settings/public-content`). نقش شما باید مجوز `settings.manage` داشته باشد.
نشست کارکنان با تأیید دومرحله‌ای لازم است. برای ثبت تغییر، هویت باید به‌تازگی تأیید شده باشد.

1. از فهرست، صفحهٔ شرایط فروش، درباره، تماس، مرکز راهنما یا راهنمای تکمیل سفارش، پرداخت یا مرجوعی را انتخاب کنید.
2. متن عمومی فعلی و پیش‌نویس را مقایسه کنید. فقط پاراگراف آغازین صفحه ویرایش می‌شود.
   پیش‌نمایش داخل پنل است. متن فارسی ساده، حداکثر ۳۰۰ نویسه و بدون عدد، پیوند، کد یا اطلاعات شخصی بنویسید.
   تعهد مالی، مهلت، ضمانت و وعدهٔ ارسال ننویسید. تأیید درستی متن بر عهدهٔ منتشرکننده است.
3. پیش از جابه‌جایی بین صفحه‌ها «ذخیرهٔ پیش‌نویس» را بزنید. متن عمومی هنوز تغییری نمی‌کند.
4. متن ذخیره‌شده را بخوانید. «انتشار پیش‌نویس» و سپس «تأیید انتشار همین نسخه» را بزنید.
   در صورت اختلاف نسخه، نوشتهٔ خود را جداگانه نگه دارید، بازخوانی کنید و پیش از ثبت دوباره دو متن را مقایسه کنید.
5. برای بازگردانی، از میان ۲۰ انتشار اخیر یک نسخه یا «انتخاب متن پیش‌فرض» را انتخاب کنید.
   پیش‌نویس را ذخیره و پس از بررسی دوباره منتشر کنید. سوابق پیشین حفظ می‌شوند.

عنوان، پیوند، توضیحات موتور جست‌وجو، فهرست و جست‌وجوی راهنما، راهنمای تعاملی،
اطلاعات فروشنده و متن حقوق مصرف‌کننده از این قسمت تغییر نمی‌کنند.
نوشتن توضیح، تنظیمات ارسال، پرداخت، مرجوعی یا رضایت کاربر را تغییر نمی‌دهد.

## Release checks

Apply the additive migration before the API. An empty table serves the existing
defaults. The web server reuses the per-route cached SEO request and reads only
the optional published introduction. Older APIs and unavailable responses fall
back to built-in text. Search and SupportHub keep the same static summaries.

A write appends a snapshot under a page lock. The version and actor-bound
command hash recognize exact retries. History restoration selects a published
version of that same page and creates a draft. Audit events record version and
source without copy. Check a staff session, permission denial, fresh MFA and
anonymous rendering in isolation before release. For application rollback,
restore the previous code and retain the additive table and audit history.

The same revision workflow covers four fixed help prose slots: find-products and compare-wishlist summaries, the find-products search FAQ answer, and the compare-wishlist save-for-later paragraph. A single no-store public projection exposes only validated published text; route identity, tour controls and policies remain code-owned, and defaults stay identical.
