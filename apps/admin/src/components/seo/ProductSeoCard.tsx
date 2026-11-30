'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, CardContent, Stack } from '@mui/material';
import type { ProductDetail } from '@iranyaragh/contracts';
import { createIdempotencyKey, updateProductSeo } from '@/lib/catalog/catalog-api';
import { SeoMetadataEditor, seoDraft } from './SeoMetadataEditor';

export function ProductSeoCard({ product, canWrite, onServerProduct }: { product: ProductDetail; canWrite: boolean; onServerProduct: (product: ProductDetail) => void }) {
  const [draft, setDraft] = useState(() => seoDraft(product));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  useEffect(() => { setDraft(seoDraft(product)); setError(null); key.current = null; }, [product]);
  const automaticDescription = product.description?.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 180) || `مشخصات و قیمت ${product.name} در ایرانی یراق`;
  async function save() {
    if (product.version === undefined) { setError('نسخهٔ کالا در دسترس نیست. صفحه را بازخوانی کنید.'); return; }
    setSaving(true); setError(null);
    key.current ??= createIdempotencyKey('product-seo');
    try {
      const result = await updateProductSeo(product.id, { ...draft, expectedVersion: product.version }, key.current);
      key.current = null;
      onServerProduct(result.product);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'ذخیرهٔ SEO ناموفق بود؛ دوباره تلاش کنید.');
    } finally { setSaving(false); }
  }
  return <Card variant="outlined"><CardContent><Stack spacing={2}>
    {error && <Alert severity="error">{error}</Alert>}
    <SeoMetadataEditor value={draft} onChange={value => { key.current = null; setDraft(value); }} automaticTitle={product.name} automaticDescription={automaticDescription} path={`/products/${product.slug}`} disabled={!canWrite || saving} />
    {canWrite && <Button variant="contained" onClick={() => void save()} disabled={saving || JSON.stringify(draft) === JSON.stringify(seoDraft(product))}>ذخیرهٔ SEO کالا</Button>}
  </Stack></CardContent></Card>;
}
