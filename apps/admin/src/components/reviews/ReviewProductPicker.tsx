import { useEffect, useState } from 'react';
import { Autocomplete, TextField } from '@mui/material';
import type { ReviewProductOption } from '@iranyaragh/contracts';
import { reviewProducts } from '@/lib/reviews/review-api';

export function ReviewProductPicker({ value, onChange, disabled }: {
  value: ReviewProductOption | null;
  onChange: (product: ReviewProductOption | null) => void;
  disabled?: boolean;
}) {
  const [input, setInput] = useState('');
  const [options, setOptions] = useState<ReviewProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const query = input.trim();
    if (!query) { setOptions([]); setLoading(false); setFailed(false); return; }
    const controller = new AbortController();
    setLoading(true); setFailed(false); setOptions([]);
    const timer = setTimeout(() => {
      reviewProducts(query, controller.signal)
        .then(items => { if (!controller.signal.aborted) setOptions(items); })
        .catch(() => { if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [input]);

  return <Autocomplete value={value} onChange={(_event, product) => onChange(product)} disabled={disabled}
    onInputChange={(_event, text, reason) => { if (reason === 'input' || reason === 'clear') setInput(text); }}
    options={options} filterOptions={items => items} isOptionEqualToValue={(item, selected) => item.id === selected.id}
    getOptionLabel={item => item.sku ? `${item.name} · ${item.sku}` : item.name}
    loading={loading} loadingText="در حال جستجو…" noOptionsText="کالایی پیدا نشد"
    renderInput={params => <TextField {...params} label="کالا" size="small" error={failed}
      helperText={failed ? 'جستجوی کالا ناموفق بود.' : 'نام، SKU یا شناسهٔ کالا'} />} />;
}
