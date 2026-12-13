'use client';

import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Stack, TextField, Typography } from '@mui/material';
import type { DeliveryGeography, ShippingGeographyRule } from '@iranyaragh/contracts';
import { readDeliveryGeography } from '@/lib/settings/delivery-geography-api';

type Option = { id: string; label: string; province?: string };
type Field = 'includeProvinceIds' | 'includeCityIds' | 'excludeProvinceIds' | 'excludeCityIds';

const fields: { key: Field; title: string; city?: boolean }[] = [
  { key: 'includeProvinceIds', title: 'استان‌های مشمول' },
  { key: 'includeCityIds', title: 'شهرهای مشمول', city: true },
  { key: 'excludeProvinceIds', title: 'استثنای استان' },
  { key: 'excludeCityIds', title: 'استثنای شهر', city: true },
];

export function ShippingGeographyFields({ value, onChange }: {
  value: ShippingGeographyRule | null;
  onChange: (value: ShippingGeographyRule | null) => void;
}) {
  const [catalog, setCatalog] = useState<DeliveryGeography | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void readDeliveryGeography(abort.signal).then(result => {
      if (!abort.signal.aborted) { setCatalog(result); setError(false); }
    }).catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [retry]);

  if (!catalog) return error ? <Alert severity="warning" action={<Button onClick={() => setRetry(n => n + 1)}>تلاش دوباره</Button>}>
    دریافت مرجع شهر و استان انجام نشد.
  </Alert> : <Typography role="status" variant="caption">دریافت مرجع شهر و استان…</Typography>;
  if (!catalog.version) return <Alert severity="info">برای تعریف شرط جغرافیایی، مرجع مقصد را در تنظیمات ارسال منتشر کنید.</Alert>;

  const provinces: Option[] = catalog.provinces.map(province => ({ id: province.id, label: province.name }));
  const cities: Option[] = catalog.provinces.flatMap(province => province.cities.map(city => ({
    id: city.id, label: city.county ? `${city.name} — ${city.county}` : city.name, province: province.name,
  })));
  function change(key: Field, picked: Option[]) {
    const next = {
      ...(value ?? { version: catalog!.version, includeProvinceIds: [], includeCityIds: [], excludeProvinceIds: [], excludeCityIds: [] }),
      [key]: picked.map(item => item.id),
    };
    onChange(fields.some(field => next[field.key].length > 0) ? next : null);
  }

  return <Stack gap={2}>
    <Typography variant="subtitle2">محدودهٔ جغرافیایی ارسال رایگان</Typography>
    <Typography variant="caption">اگر محدودهٔ مشمول خالی باشد، همهٔ مقصدهای تأییدشده مشمول هستند. استثناها اولویت دارند.</Typography>
    {value && value.version !== catalog.version && <Alert severity="warning" action={
      <Button onClick={() => onChange({ ...value, version: catalog.version })}>تأیید نسخهٔ تازه</Button>
    }>نسخهٔ مرجع تغییر کرده است. انتخاب‌ها را با فهرست تازه تطبیق دهید.</Alert>}
    {fields.map(field => {
      const options = field.city ? cities : provinces;
      const selected = (value?.[field.key] ?? []).map(id => options.find(option => option.id === id) ?? { id, label: id });
      return <Autocomplete key={field.key} multiple options={options} value={selected} size="small"
        isOptionEqualToValue={(a, b) => a.id === b.id}
        getOptionKey={option => option.id}
        getOptionLabel={option => option.province ? `${option.label} — ${option.province}` : option.label}
        onChange={(_event, values) => change(field.key, values)}
        renderInput={params => <TextField {...params} label={field.title} />}
      />;
    })}
    {value && <Typography variant="caption">
      {value.includeProvinceIds.length.toLocaleString('fa-IR')} استان و {value.includeCityIds.length.toLocaleString('fa-IR')} شهر مشمول،
      {' '}{(value.excludeProvinceIds.length + value.excludeCityIds.length).toLocaleString('fa-IR')} استثنا
    </Typography>}
  </Stack>;
}
