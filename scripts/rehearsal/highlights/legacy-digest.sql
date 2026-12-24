-- Complete legacy fixture row snapshots, ordered and retained across upgrade.
SELECT jsonb_build_object(
  'users', (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM "User" u WHERE u.id = 'highlight-rehearsal-actor'),
  'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM "Product" p WHERE p.id = 'highlight-rehearsal-product'),
  'media', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM "ProductMedia" m WHERE m.id IN ('rehearsal-cover','rehearsal-legacy-poster','rehearsal-legacy-video')),
  'renditions', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM "ProductMediaRendition" r WHERE r.id IN ('rehearsal-cover-thumb','rehearsal-legacy-playback'))
)::text;
