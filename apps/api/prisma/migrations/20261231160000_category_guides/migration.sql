-- One atomic import. Replaying this migration after an editor clears a list
-- must never resurrect links. Missing entities do not create placeholder data.
DO $migration$
BEGIN
  IF to_regclass('"CategoryGuide"') IS NOT NULL THEN
    RETURN;
  END IF;

  CREATE TABLE "CategoryGuide" (
    "categoryId" TEXT NOT NULL REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "postId" TEXT NOT NULL REFERENCES "BlogPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "position" INTEGER NOT NULL CHECK ("position" >= 0),
    "label" VARCHAR(160),
    PRIMARY KEY ("categoryId", "postId")
  );
  CREATE UNIQUE INDEX "CategoryGuide_categoryId_position_key" ON "CategoryGuide"("categoryId", "position");
  CREATE INDEX "CategoryGuide_postId_idx" ON "CategoryGuide"("postId");

  -- Ordered anchor text from CollectionPage at 092dda53. Resolve historical
  -- URLs to their owners too. Visibility is evaluated at request time.
  WITH legacy(category_slug, post_slug, position, label) AS (VALUES
    ('concealed-cabinet-hinges', 'cabinet-hinge-buying-guide', 0, 'راهنمای خرید لولا گازور'),
    ('concealed-cabinet-hinges', 'how-to-choose-soft-close-cabinet-hinges', 1, 'راهنمای انتخاب لولا آرام‌بند کابینت'),
    ('concealed-cabinet-hinges', 'how-many-hinges-per-cabinet-door', 2, 'برای هر درب کابینت چند لولا لازم است؟'),
    ('concealed-cabinet-hinges', 'overlay-vs-inset-cabinet-hinge', 3, 'تفاوت لولا گازور روکار و توکار'),
    ('concealed-cabinet-hinges', 'how-to-install-concealed-cabinet-hinge', 4, 'روش نصب لولا گازور'),
    ('concealed-cabinet-hinges', 'how-to-adjust-cabinet-hinges', 5, 'روش رگلاژ لولا کابینت'),
    ('concealed-cabinet-hinges', 'cabinet-hinge-door-troubleshooting', 6, 'عیب‌یابی درِ کابینت و لولا'),
    ('drawer-slides', 'drawer-slide-measuring-guide', 0, 'روش اندازه‌گیری ریل کشو'),
    ('drawer-slides', 'ball-bearing-vs-tandem-drawer-slides', 1, 'مقایسه ریل ساچمه‌ای و تاندم'),
    ('drawer-slides', 'drawer-sticking-opening-troubleshooting', 2, 'عیب‌یابی گیرکردن و بازشدن کشو'),
    ('drawer-slides', 'install-undermount-drawer-slides', 3, 'روش نصب ریل مخفی کشو'),
    ('cabinet-legs', 'cabinet-leg-height-toe-kick-installation', 0, 'انتخاب ارتفاع پایه و نصب پاخور کابینت'),
    ('cabinet-legs', 'replace-broken-cabinet-leg', 1, 'تعویض پایه شکسته کابینت'),
    ('adhesives', 'cabinet-mdf-adhesive-guide', 0, 'راهنمای انتخاب چسب MDF و چوب کابینت'),
    ('adhesives', 'instant-123-vs-wood-glue', 1, 'تفاوت چسب ۱۲۳ و چسب چوب'),
    ('adhesives', 'silicone-vs-polyurethane-sealant', 2, 'مقایسه درزگیر سیلیکونی و پلی‌یورتان'),
    ('cabinet-gas-springs', 'cabinet-lift-selection-guide', 0, 'راهنمای انتخاب جک کابینت بالارونده'),
    ('cabinet-drawer-locks', 'replace-cabinet-drawer-lock', 0, 'روش تعویض قفل کمد و کشو'),
    ('cabinet-magnets', 'cabinet-magnet-buying-guide', 0, 'راهنمای انتخاب مگنت کابینت'),
    ('cabinet-magnets', 'linear-vs-butterfly-cabinet-magnet', 1, 'مقایسه مگنت خطی و پروانه‌ای'),
    ('cabinet-magnets', 'push-to-open-cabinet-door-troubleshooting', 2, 'عیب‌یابی درب کابینت فشاری')
  ), resolved AS (
    SELECT DISTINCT ON (c.id, p.id) c.id AS category_id, p.id AS post_id, l.*
    FROM legacy l
    LEFT JOIN "CategorySlugAlias" ca ON ca.slug = l.category_slug
    LEFT JOIN "BlogPostSlug" pa ON pa.slug = l.post_slug
    JOIN "Category" c ON c.id = COALESCE((SELECT id FROM "Category" WHERE slug = l.category_slug), ca."categoryId")
    JOIN "BlogPost" p ON p.id = COALESCE((SELECT id FROM "BlogPost" WHERE slug = l.post_slug), pa."postId")
    ORDER BY c.id, p.id, l.position, l.category_slug
  )
  INSERT INTO "CategoryGuide" ("categoryId", "postId", "position", "label")
  SELECT category_id, post_id,
         row_number() OVER (PARTITION BY category_id ORDER BY category_slug, position) - 1, label
  FROM resolved;
END
$migration$;
