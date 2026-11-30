'use client';

import { Alert, Box, Button, Divider, Stack, TextField, Typography } from '@mui/material';
import type { SeoMetadataFields } from '@iranyaragh/contracts';

export type SeoDraft = Required<Pick<SeoMetadataFields, 'seoTitle' | 'seoDescription' | 'seoFocusKeyword' | 'seoOgTitle' | 'seoOgDescription'>>;
export const emptySeoDraft = (): SeoDraft => ({ seoTitle: null, seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null });
export function seoDraft(value: SeoMetadataFields | null | undefined): SeoDraft {
  return { seoTitle: value?.seoTitle ?? null, seoDescription: value?.seoDescription ?? null, seoFocusKeyword: value?.seoFocusKeyword ?? null, seoOgTitle: value?.seoOgTitle ?? null, seoOgDescription: value?.seoOgDescription ?? null };
}

export function SeoMetadataEditor({ value, onChange, automaticTitle, automaticDescription, path, disabled = false }: {
  value: SeoDraft;
  onChange: (value: SeoDraft) => void;
  automaticTitle: string;
  automaticDescription: string;
  path: string;
  disabled?: boolean;
}) {
  const title = value.seoTitle?.trim() || automaticTitle;
  const description = value.seoDescription?.trim() || automaticDescription;
  const set = (key: keyof SeoDraft, text: string) => onChange({ ...value, [key]: text || null });
  return <Stack spacing={2} dir="rtl">
    <Typography variant="subtitle1" fontWeight={800}>بهینه‌سازی برای موتورهای جستجو</Typography>
    <Alert severity="info">عنوان و توضیح خالی به‌صورت خودکار از اطلاعات واقعی صفحه ساخته می‌شوند. شمارش نویسه فقط راهنمای ویرایش است و طول نمایش در گوگل را تضمین نمی‌کند.</Alert>
    <TextField label="عنوان SEO" value={value.seoTitle ?? ''} disabled={disabled} onChange={event => set('seoTitle', event.target.value)} helperText={`${(value.seoTitle ?? '').length} / ۹۰ نویسه · ${value.seoTitle ? 'ویرایش دستی' : 'خودکار'}`} slotProps={{ htmlInput: { maxLength: 90 } }} />
    <TextField label="توضیح متا" value={value.seoDescription ?? ''} disabled={disabled} multiline minRows={2} onChange={event => set('seoDescription', event.target.value)} helperText={`${(value.seoDescription ?? '').length} / ۲۵۰ نویسه · ${value.seoDescription ? 'ویرایش دستی' : 'خودکار'}`} slotProps={{ htmlInput: { maxLength: 250 } }} />
    <Button size="small" disabled={disabled || (!value.seoTitle && !value.seoDescription)} onClick={() => onChange({ ...value, seoTitle: null, seoDescription: null })}>بازگشت عنوان و توضیح به حالت خودکار</Button>
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2, bgcolor: 'background.paper' }} aria-label="پیش‌نمایش تقریبی نتیجهٔ جستجو">
      <Typography variant="caption" dir="ltr" display="block" color="success.main">iraniyaragh.com{path}</Typography>
      <Typography color="primary.main" fontWeight={700}>{title} {title.includes('ایرانی یراق') ? '' : '| ایرانی یراق'}</Typography>
      <Typography variant="body2" color="text.secondary">{description}</Typography>
    </Box>
    <Divider />
    <Typography variant="subtitle2" fontWeight={700}>تنظیمات اجتماعی و تحریری</Typography>
    <TextField label="عبارت تمرکز تحریری (فقط برای بررسی داخلی)" value={value.seoFocusKeyword ?? ''} disabled={disabled} onChange={event => set('seoFocusKeyword', event.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
    <TextField label="عنوان اشتراک‌گذاری" value={value.seoOgTitle ?? ''} disabled={disabled} onChange={event => set('seoOgTitle', event.target.value)} helperText="خالی باشد، عنوان SEO یا عنوان خودکار به کار می‌رود." slotProps={{ htmlInput: { maxLength: 90 } }} />
    <TextField label="توضیح اشتراک‌گذاری" value={value.seoOgDescription ?? ''} disabled={disabled} multiline minRows={2} onChange={event => set('seoOgDescription', event.target.value)} helperText="خالی باشد، توضیح متا به کار می‌رود." slotProps={{ htmlInput: { maxLength: 250 } }} />
  </Stack>;
}
