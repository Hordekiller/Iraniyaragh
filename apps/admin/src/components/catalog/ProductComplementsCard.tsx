'use client';

import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Card, CardContent, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { MAX_PRODUCT_COMPLEMENTS, type ProductComplementSummary, type ProductComplementsConfig, type ProductComplementsUpdate } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { createIdempotencyKey, getProductComplements, listProducts, saveProductComplements } from '@/lib/catalog/catalog-api';

type PendingWrite = { key: string; input: ProductComplementsUpdate };

export function ProductComplementsCard({ productId, canWrite }: Readonly<{ productId: string; canWrite: boolean }>) {
  const [config, setConfig] = useState<ProductComplementsConfig | null>(null);
  const [draft, setDraft] = useState<ProductComplementSummary[]>([]);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<ProductComplementSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    getProductComplements(productId, abort.signal)
      .then(result => {
        if (abort.signal.aborted) return;
        setConfig(result);
        setDraft(result.items);
        setStale(false);
      })
      .catch(() => { if (!abort.signal.aborted) setError('دریافت محصولات مکمل ممکن نشد.'); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => { abort.abort(); };
  }, [productId, reload]);

  useEffect(() => {
    const term = query.trim();
    if (!canWrite || term.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      listProducts({ search: term, status: 'PUBLISHED', perPage: 12 }, abort.signal)
        .then(({ items }) => {
          if (!abort.signal.aborted) setOptions(items.filter(item => item.id !== productId));
        })
        .catch(() => { if (!abort.signal.aborted) setSearchFailed(true); })
        .finally(() => { if (!abort.signal.aborted) setSearching(false); });
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [canWrite, productId, query]);

  function updateQuery(text: string) {
    setQuery(text);
    setOptions([]);
    setSearchFailed(false);
    setSearching(false);
  }

  function loadLatest() {
    setLoading(true);
    setError('');
    setSaved(false);
    setReload(key => key + 1);
  }

  async function save(command: PendingWrite) {
    setSaving(true);
    setPending(command);
    setError('');
    setSaved(false);
    try {
      const result = await saveProductComplements(productId, command.input, command.key);
      setConfig(result);
      setDraft(result.items);
      setPending(null);
      setSaved(true);
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'STALE_VERSION') {
        setStale(true);
        setPending(null);
        setError('فهرست در نشست دیگری تغییر کرده است. وضعیت ثبت‌شده را دوباره دریافت کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.code !== 'CONFLICT' && cause.statusCode !== 429) {
        setPending(null);
        setError(cause.code === 'INVALID_REFERENCE' ? 'یکی از کالاهای انتخاب‌شده در دسترس نیست.' : 'ثبت محصولات مکمل پذیرفته نشد.');
      } else {
        setError('نتیجهٔ ثبت مشخص نیست. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setSaving(false);
    }
  }

  const changed = config && (config.items.length !== draft.length || draft.some((item, index) => item.id !== config.items[index]?.id));

  return <Card variant="outlined"><CardContent><Stack spacing={2}>
    <Typography component="h2" variant="subtitle1" fontWeight={800}>محصولات مکمل</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">فهرست محصولات مکمل ثبت شد.</Alert>}
    {loading && <CircularProgress size={20} aria-label="در حال دریافت محصولات مکمل" />}
    {!loading && (!config || stale) && <Button onClick={loadLatest}>دریافت فهرست ثبت‌شده</Button>}
    {!loading && config && (canWrite ? <>
      <Autocomplete
        multiple
        filterSelectedOptions
        disabled={saving || Boolean(pending) || stale}
        value={draft}
        options={options}
        inputValue={query}
        loading={searching}
        filterOptions={items => items}
        isOptionEqualToValue={(item, value) => item.id === value.id}
        getOptionLabel={item => item.name}
        onInputChange={(_event, value) => updateQuery(value)}
        onChange={(_event, items) => {
          if (items.length <= MAX_PRODUCT_COMPLEMENTS) { setDraft(items); setSaved(false); }
        }}
        getOptionDisabled={() => draft.length >= MAX_PRODUCT_COMPLEMENTS}
        noOptionsText={query.trim().length < 2 ? 'حداقل دو حرف از نام کالا را بنویسید.' : 'کالایی پیدا نشد.'}
        renderInput={params => <TextField {...params} label="انتخاب کالای مکمل" error={searchFailed} helperText={searchFailed ? 'جستجوی کاتالوگ ناموفق بود.' : 'کالاها به ترتیب انتخاب در فروشگاه نمایش داده می‌شوند.'} />}
      />
      {pending ? <Button disabled={saving} onClick={() => void save(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
        <Button variant="outlined" disabled={saving || !changed || stale} onClick={() => void save({
          key: createIdempotencyKey('product-complements'),
          input: { expectedVersion: config.version, productIds: draft.map(item => item.id) },
        })}>ذخیرهٔ محصولات مکمل</Button>}
    </> : <Typography variant="body2">{draft.map(item => item.name).join('، ') || 'محصول مکملی ثبت نشده است.'}</Typography>)}
  </Stack></CardContent></Card>;
}
