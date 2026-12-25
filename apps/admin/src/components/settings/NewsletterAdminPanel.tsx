'use client';

import { Alert, Button, Chip, Paper, Stack, Typography } from '@mui/material';

export type NewsletterAdminStatus = {
  consentVersion: string;
  channels: {
    sms: {
      available: boolean;
      subscribed: number;
      maxRecipients: number | null;
      maxCostPerSendIrr: number | null;
      dailyMaxSends: number | null;
      minIntervalHours: number | null;
    };
    email: { available: boolean; subscribed: number };
  };
};
const count = new Intl.NumberFormat('fa-IR');

export function NewsletterAdminPanel({ status, error, refresh }: {
  status?: NewsletterAdminStatus; error: boolean; refresh: () => void;
}) {
  return <Paper variant="outlined" sx={{ p: 3 }}>
    <Stack spacing={2}>
      <Typography variant="h6" component="h2" fontWeight={700}>خبرنامه و کانال‌های پیام‌رسانی</Typography>
      <Typography variant="body2">آمار عضویت و آمادگی ارسال از سرور دریافت می‌شود. ارسال تبلیغاتی فقط با رضایت ثبت‌شدهٔ مشتری و خط مجاز انجام می‌شود؛ پیامک تراکنشی سفارش مستقل است.</Typography>
      {error && <Alert severity="warning">آمادگی سرویس خبرنامه تأیید نشد. زمان‌بندی پیامک غیرفعال می‌ماند.</Alert>}
      {!status && !error && <Typography role="status">در حال دریافت وضعیت خبرنامه…</Typography>}
      {status && <>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          {([
            ['پیامک', status.channels.sms],
            ['ایمیل', status.channels.email],
          ] as const).map(([label, channel]) => <Paper key={label} variant="outlined" sx={{ flex: 1, p: 2 }}>
            <Stack spacing={1} alignItems="flex-start">
              <Typography component="h3" fontWeight={700}>{label}</Typography>
              <Chip label={channel.available ? 'آمادهٔ زمان‌بندی' : 'در انتظار فعال‌سازی معتبر'} color={channel.available ? 'success' : 'default'} size="small" />
              <Typography variant="body2">{count.format(channel.subscribed)} عضو تأییدشدهٔ دارای رضایت</Typography>
            </Stack>
          </Paper>)}
        </Stack>
        <Typography variant="caption">نسخهٔ رضایت: {status.consentVersion}</Typography>
        <Typography variant="body2">سقف هر کمپین پیامکی: {status.channels.sms.maxRecipients == null ? 'تعیین نشده' : count.format(status.channels.sms.maxRecipients)}</Typography>
        <Typography variant="body2">سقف هزینهٔ هر پیامک (ریال): {status.channels.sms.maxCostPerSendIrr == null ? 'تعیین نشده' : count.format(status.channels.sms.maxCostPerSendIrr)}</Typography>
        <Typography variant="body2">سقف ارسال روزانه: {status.channels.sms.dailyMaxSends == null ? 'تعیین نشده' : count.format(status.channels.sms.dailyMaxSends)}</Typography>
        <Typography variant="body2">فاصلهٔ حداقل پیام‌ها به هر مشترک (ساعت): {status.channels.sms.minIntervalHours == null ? 'تعیین نشده' : count.format(status.channels.sms.minIntervalHours)}</Typography>
        <Alert severity="info">اطلاعات خط و کلید API در سرور تنظیم می‌شوند. آمادگی زمان‌بندی، به معنی تضمین تحویل پیام به مخاطب نیست و هدیهٔ عضویت خودکار تعریف نشده است.</Alert>
      </>}
      <Button onClick={refresh} sx={{ alignSelf: 'flex-start' }}>دریافت دوبارهٔ وضعیت خبرنامه</Button>
    </Stack>
  </Paper>;
}
