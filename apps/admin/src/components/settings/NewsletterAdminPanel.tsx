'use client';

import { Alert, Button, Chip, Paper, Stack, Typography } from '@mui/material';

import type { NewsletterAdminStatus } from '@iranyaragh/contracts';
const count = new Intl.NumberFormat('fa-IR');
const reasonLabels = new Map(Object.entries({
  NOT_PRODUCTION: 'ارسال واقعی فقط در محیط تولید مجاز است.',
  SMS_PROVIDER_DISABLED: 'سرویس پیامک در سرور غیرفعال است.',
  DISABLED: 'مجوز فعال‌سازی خبرنامه در سرور ثبت نشده است.',
  INVALID_CONFIGURATION: 'یک یا چند تنظیم ضروری معتبر نیست.',
  POLICY_NOT_APPROVED: 'نسخهٔ سیاست و رضایت خبرنامه هنوز تأیید نشده است.',
}));
const welcomeReasons = new Map(Object.entries({
  DISABLED: 'هدیه عضویت غیرفعال است.',
  DISPLAY_NOT_APPROVED: 'نمایش هدیه به حساب مشتری هنوز تأیید نشده است.',
  SMS_NOT_READY: 'آمادگی سیاست پیامک خبرنامه تأیید نشده است.',
  APPROVAL_MISSING: 'شناسه یا نسخه تأییدشده پیشنهاد ناقص است.',
  PROMOTION_UNAVAILABLE: 'پیشنهاد فعال یا معتبر زمانی نیست.',
  PROMOTION_REVISION_CHANGED: 'شرایط پیشنهاد تغییر کرده و نیازمند تأیید مجدد است.',
  UNSUPPORTED_TERMS: 'شرایط پیشنهاد یا سقف مالی برای نمایش قابل تأیید نیست.',
  CAPACITY_EXHAUSTED: 'ظرفیت استفاده کمپین کامل شده است.',
}));
const reviewReasons = new Map(Object.entries({
  DISABLED: 'دعوت ثبت نظر غیرفعال است.',
  SMS_NOT_READY: 'خط و سیاست پیامک خبرنامه آماده نیست.',
  POLICY_NOT_APPROVED: 'نسخهٔ رضایت و متن دعوت ثبت نظر تأیید نشده است.',
  INVALID_CUTOFF: 'زمان شروع معتبر ارسال تنظیم نشده است.',
}));
const fieldLabels = new Map(Object.entries({
  NEWSLETTER_SMS_ENABLED: 'مجوز فعال‌سازی',
  NEWSLETTER_SMS_APPROVED_POLICY_VERSION: 'نسخهٔ سیاست تأییدشده',
  NEWSLETTER_SMS_API_KEY: 'کلید جداگانهٔ پیامک تبلیغاتی',
  NEWSLETTER_SMS_LINE_NUMBER: 'خط ارسال تبلیغاتی مجاز',
  NEWSLETTER_SMS_TIMEOUT_MS: 'مهلت درخواست',
  NEWSLETTER_SMS_MAX_RECIPIENTS: 'سقف مخاطبان هر کمپین',
  NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: 'سقف هزینهٔ هر پیامک',
  NEWSLETTER_SMS_DAILY_MAX_SENDS: 'سقف ارسال روزانه',
  NEWSLETTER_SMS_MIN_INTERVAL_HOURS: 'حداقل فاصلهٔ پیام‌ها',
}));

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
          ] as const).map(([label, channel]) => <Paper key={label} variant="outlined" sx={{ flex: 1, p: 2 }}>
            <Stack spacing={1} alignItems="flex-start">
              <Typography component="h3" fontWeight={700}>{label}</Typography>
              <Chip label={channel.available ? 'آمادهٔ زمان‌بندی' : 'در انتظار فعال‌سازی معتبر'} color={channel.available ? 'success' : 'default'} size="small" />
              <Typography variant="body2">{count.format(channel.subscribed)} عضو تأییدشدهٔ دارای رضایت</Typography>
            </Stack>
          </Paper>)}
        </Stack>
        {status.channels.sms.readiness ? <>
          <Typography variant="body2">کلید تبلیغاتی پیکربندی شده: {status.channels.sms.readiness.keyConfigured ? 'بله' : 'خیر'} · خط ارسال پیکربندی شده: {status.channels.sms.readiness.lineConfigured ? 'بله' : 'خیر'}</Typography>
          <Typography variant="body2">مجوز فعال‌سازی: {status.channels.sms.readiness.enabled ? 'فعال' : 'غیرفعال'} · سیاست تأییدشده: {status.channels.sms.readiness.approvedPolicy ? 'بله' : 'خیر'} · محیط تولید: {status.channels.sms.readiness.production ? 'بله' : 'خیر'} · ارائه‌دهنده مجاز: {status.channels.sms.readiness.providerModeAllowed ? 'بله' : 'خیر'}</Typography>
          {status.channels.sms.readiness.blockingReasons.length > 0 && <Alert severity="warning">
            {status.channels.sms.readiness.blockingReasons.map(reason => <Typography key={reason} variant="body2">{reasonLabels.get(reason) ?? 'مانع ناشناخته؛ تنظیمات سرور بررسی شود.'}</Typography>)}
            {status.channels.sms.readiness.missingFields.map(field => <Typography key={field} variant="body2">نیازمند بررسی: {fieldLabels.get(field) ?? 'تنظیم ضروری'} {fieldLabels.get(field) && <bdi>{field}</bdi>}</Typography>)}
          </Alert>}
        </> : <Alert severity="info">جزئیات آمادگی از این نسخهٔ سرور دریافت نشد.</Alert>}
        <Typography variant="caption">نسخهٔ رضایت: {status.consentVersion}</Typography>
        {status.channels.sms.readiness?.blockingReasons.length === 0 && !status.channels.sms.available &&
          <Alert severity="info">عضویت پیامکی آماده است؛ مجوز و زمان شروع مستقل کمپین هنوز تأیید نشده است.</Alert>}
        <Typography variant="body2">سقف هر کمپین پیامکی: {status.channels.sms.maxRecipients == null ? 'تعیین نشده' : count.format(status.channels.sms.maxRecipients)}</Typography>
        <Typography variant="body2">سقف هزینهٔ هر پیامک (ریال): {status.channels.sms.maxCostPerSendIrr == null ? 'تعیین نشده' : count.format(status.channels.sms.maxCostPerSendIrr)}</Typography>
        <Typography variant="body2">سقف ارسال روزانه: {status.channels.sms.dailyMaxSends == null ? 'تعیین نشده' : count.format(status.channels.sms.dailyMaxSends)}</Typography>
        <Typography variant="body2">فاصلهٔ حداقل پیام‌ها به هر مشترک (ساعت): {status.channels.sms.minIntervalHours == null ? 'تعیین نشده' : count.format(status.channels.sms.minIntervalHours)}</Typography>
        <Alert severity={status.welcomeCoupon?.ready ? 'success' : 'info'}>
          <Typography variant="body2" fontWeight={700}>آمادگی هدیه عضویت</Typography>
          {status.welcomeCoupon?.ready ? 'شرایط و نمایش پیشنهاد در سرور آماده است؛ تخصیص و تخفیف نهایی تضمین نمی‌شود.' :
            status.welcomeCoupon?.blockingReason ? (welcomeReasons.get(status.welcomeCoupon.blockingReason) ?? 'آمادگی هدیه نیازمند بررسی است.') :
              'آمادگی هدیه عضویت از سرور تأیید نشده است.'}
          <Typography variant="body2">ارسال خودکار کد با پیامک: {status.welcomeCoupon?.smsDeliveryReady === true ? 'آماده زمان‌بندی (تحویل تضمین نمی‌شود)' : 'غیرفعال یا تأیید نشده'}</Typography>
        </Alert>
        <Alert severity={status.reviewInvitations?.ready ? 'success' : 'info'}>
          <Typography variant="body2" fontWeight={700}>دعوت پیامکی ثبت نظر پس از تحویل</Typography>
          {status.reviewInvitations?.ready ? 'آمادهٔ زمان‌بندی با رضایت جداگانهٔ مشتری؛ تحویل پیام تضمین نمی‌شود.' :
            status.reviewInvitations?.blockingReason ? (reviewReasons.get(status.reviewInvitations.blockingReason) ?? 'آمادگی نیازمند بررسی است.') : 'آمادگی از سرور تأیید نشده است.'}
        </Alert>
        <Alert severity="info">اطلاعات خط و کلید API در سرور تنظیم می‌شوند. آمادگی تنظیمات به معنی تأیید خط یا اعتبار حساب توسط ارائه‌دهنده و تضمین تحویل پیام نیست. کد هدیه در حساب مشتری قابل مشاهده است؛ پیامک خودکار فقط با مجوز جداگانه و رعایت سقف ارسال و رضایت مشتری زمان‌بندی می‌شود.</Alert>
        {status.channels.sms.alertReport && <Paper variant="outlined" sx={{p:2}}>
          <Typography component="h3" fontWeight={700}>گزارش پیامک‌های خودکار (۳۰ روز اخیر)</Typography>
          <Typography variant="body2">گزارش تحویل: {status.channels.sms.alertReport.reportEnabled?'فعال':'غیرفعال'} · ارجاع به ارائه‌دهنده: {count.format(status.channels.sms.alertReport.submitted)} · ارسال ناموفق: {count.format(status.channels.sms.alertReport.dispatchFailed)} · نتیجه ارسال نامشخص: {count.format(status.channels.sms.alertReport.dispatchUnknown)}</Typography>
          <Typography variant="body2">رسیده به گوشی: {count.format(status.channels.sms.alertReport.handsetDelivered)} · نرسیده: {count.format(status.channels.sms.alertReport.handsetNotDelivered)} · در انتظار: {count.format(status.channels.sms.alertReport.carrierPending)} · تحویل نامشخص: {count.format(status.channels.sms.alertReport.reportUnknown)}</Typography>
          <Typography variant="body2">{status.channels.sms.alertReport.providerCostTotal===null?'هزینه گزارش‌شده: نامشخص':`هزینه گزارش‌شده ارائه‌دهنده: ${status.channels.sms.alertReport.providerCostTotal} (برای ${count.format(status.channels.sms.alertReport.providerCostCount)} پیام؛ واحد و تسویه نهایی تأیید نشده)`}</Typography>
        </Paper>}
      </>}
      <Button onClick={refresh} sx={{ alignSelf: 'flex-start' }}>دریافت دوبارهٔ وضعیت خبرنامه</Button>
    </Stack>
  </Paper>;
}
