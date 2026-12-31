-- Additive homepage presentation changes; catalog, products, price and inventory are unchanged.
ALTER TABLE "HomepageCollectionConfig" ADD COLUMN "benefits" JSONB;
UPDATE "HomepageCollectionConfig" SET "benefits" = '[{"id":"consultation","title":"مشاوره تخصصی","subtitle":"راهنمای انتخاب یراق","href":"/help","enabled":true},{"id":"local-online","title":"خرید حضوری و آنلاین","subtitle":"فروشگاه ایرانی یراق در کرج","href":"/about","enabled":true},{"id":"project","title":"تأمین پروژه‌ای","subtitle":"برای همکاران و کابینت‌سازان","href":"/help","enabled":true}]'::jsonb WHERE "benefits" IS NULL;
UPDATE "HomepageBannerConfig"
SET "banners" = "banners" || '[{"id":"home-project-buying-v2","placement":"AFTER_RAILS","title":"قیمت همکار و خرید پروژه‌ای","subtitle":"برای تأمین یراق چند کابینت یا خرید عمده، با فروشگاه درباره شرایط همکاری و انتخاب کالا هماهنگ کنید.","ctaLabel":"مشاوره خرید همکار","href":"/help","desktopMediaId":"cabinet-drawer-hero","mobileMediaId":null,"imageAlt":"ریل کشوی کابینت","enabled":true,"publishAt":null,"unpublishAt":null}]'::jsonb,
    "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE jsonb_typeof("banners") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("banners") AS item WHERE item->>'id' = 'home-project-buying-v2');
UPDATE "HomepageBannerConfig"
SET "banners" = "banners" || '[{"id":"home-custom-doors-v2","placement":"AFTER_SCREWS","title":"تولید درب سفارشی دکوفیکس","subtitle":"مدل، پروفیل، شیشه و مشخصات دلخواه درب را در مسیر سفارش اختصاصی انتخاب کنید.","ctaLabel":"سفارش ساخت درب","href":"/custom-doors","desktopMediaId":"cabinet-handle-hero","mobileMediaId":null,"imageAlt":"دستگیره کابینت چوبی","enabled":true,"publishAt":null,"unpublishAt":null}]'::jsonb,
    "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE jsonb_typeof("banners") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("banners") AS item WHERE item->>'id' = 'home-custom-doors-v2');
