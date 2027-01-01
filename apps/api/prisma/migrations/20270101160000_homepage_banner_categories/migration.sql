-- Preserve the legacy marker for older clients. An existing target always wins.
WITH mapped AS (
  SELECT cfg.id, jsonb_agg(
    CASE WHEN c.id IS NOT NULL THEN item || jsonb_build_object('afterCategoryId', c.id)
         ELSE item END ORDER BY ord
  ) AS items
  FROM "HomepageBannerConfig" cfg
  CROSS JOIN LATERAL jsonb_array_elements(cfg."placedBanners") WITH ORDINALITY AS b(item, ord)
  LEFT JOIN "Category" c ON NOT (item ? 'afterCategoryId') AND c.slug = CASE item->>'placement'
    WHEN 'AFTER_RAILS' THEN 'drawer-slides'
    WHEN 'AFTER_SCREWS' THEN 'screws-and-wall-plugs'
  END
  GROUP BY cfg.id
)
UPDATE "HomepageBannerConfig" cfg
SET "placedBanners" = mapped.items, "version" = cfg."version" + 1, "updatedAt" = CURRENT_TIMESTAMP
FROM mapped WHERE mapped.id = cfg.id AND cfg."placedBanners" IS DISTINCT FROM mapped.items;
