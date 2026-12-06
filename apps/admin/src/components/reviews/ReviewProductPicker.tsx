import { useEffect, useState } from 'react';
import { Autocomplete, TextField } from '@mui/material';
import type { ReviewProductOption } from '@iranyaragh/contracts';
import { reviewProducts } from '@/lib/reviews/review-api';

const productLabel = (item: ReviewProductOption) => item.sku ? `${item.name} · ${item.sku}` : item.name;

export function ReviewProductPicker({ value, onChange, disabled }: {
  value: ReviewProductOption | null;
  onChange: (product: ReviewProductOption | null) => void;
  disabled?: boolean;
}) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<ReviewProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const query = search.trim();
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
  }, [search]);

  return <Autocomplete disablePortal value={value} inputValue={input} disabled={disabled}
    onChange={(_event, product) => {
      setInput(product ? productLabel(product) : '');
      setSearch('');
      onChange(product);
    }}
    onInputChange={(_event, text, reason) => {
      if (reason === 'input' || reason === 'clear') { setInput(text); setSearch(text); }
    }}
    options={options} filterOptions={items => items} isOptionEqualToValue={(item, selected) => item.id === selected.id}
    getOptionLabel={productLabel}
    loading={loading} loadingText="در حال جستجو…" noOptionsText="کالایی پیدا نشد"
    renderInput={params => <TextField {...params} label="کالا" size="small" error={failed}
      helperText={failed ? 'جستجوی کالا ناموفق بود.' : 'نام، SKU یا شناسهٔ کالا'} />} />;
}
