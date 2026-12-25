'use client';

import type { SmsSettingsSnapshot } from '@iranyaragh/contracts';
import { Alert, Box, Card, CardContent, Chip, Stack, Typography } from '@mui/material';

const purposes = [
  ['otp', 'ورود و کد تأیید'],
  ['orderPaid', 'پرداخت سفارش'],
  ['shipmentDispatched', 'ارسال مرسوله'],
  ['shipmentDelivered', 'تحویل مرسوله'],
  ['shipmentTracking', 'کد رهگیری مرسوله'],
  ['orderCancelled', 'لغو سفارش'],
  ['orderExpired', 'پایان مهلت پرداخت'],
  ['orderReady', 'آماده‌شدن سفارش'],
  ['deliveryReport', 'استعلام تحویل پیامک'],
  ['testSend', 'ارسال آزمایشی کنترل‌شده'],
] as const;

const purposeFields: Partial<Record<(typeof purposes)[number][0], string>> = {
  shipmentTracking: 'SMS_IR_SHIPMENT_TRACKING_ENABLED / SMS_IR_SHIPMENT_TRACKING_FROM',
  orderCancelled: 'SMS_IR_ORDER_STATUS_ENABLED / SMS_IR_ORDER_STATUS_FROM',
  orderExpired: 'SMS_IR_ORDER_STATUS_ENABLED / SMS_IR_ORDER_STATUS_FROM',
  orderReady: 'SMS_IR_ORDER_STATUS_ENABLED / SMS_IR_ORDER_STATUS_FROM',
  deliveryReport: 'SMS_IR_DELIVERY_REPORT_ENABLED / SMS_IR_DELIVERY_REPORT_FROM',
  testSend: 'SMS_IR_TEST_SEND_ENABLED / SMS_IR_TEST_MOBILE',
};
const reasonLabels = new Map(Object.entries({
  PROVIDER_NOT_CONFIGURED: 'ارائه‌دهندهٔ پیامک در سرور آماده نیست.',
  BASE_TEMPLATES_NOT_READY: 'قالب‌های ضروری پیامک را تکمیل کنید.',
  TEMPLATE_MISSING: 'شناسهٔ قالب را از بخش قالب‌های SMS.ir ثبت کنید.',
  TEMPLATE_INVALID: 'شناسهٔ قالب معتبر نیست.',
  TEMPLATE_DUPLICATE: 'شناسهٔ قالب با کاربرد دیگری تکراری است.',
  DISABLED: 'مجوز فعال‌سازی این قابلیت در تنظیمات سرور غیرفعال است.',
  INVALID_CUTOFF: 'زمان شروع معتبر UTC در سرور تنظیم نشده یا هنوز نرسیده است.',
  PROVIDER_CAPABILITY_MISSING: 'این امکان از سوی ارائه‌دهنده در دسترس نیست.',
  TEST_DESTINATION_MISSING: 'مقصد خصوصی و مجاز آزمایش در سرور تنظیم نشده است.',
}));
const warningLabels = new Map(Object.entries({
  TEMPLATE_ID_INT32_COMPATIBILITY: 'سازگاری شناسهٔ قالب با محدودیت عددی ارائه‌دهنده باید تأیید شود.',
}));

export function SmsReadinessPanel({ readiness }: { readiness?: SmsSettingsSnapshot['purposeReadiness'] }) {
  return <Card>
    <CardContent>
      <Typography variant="h6" component="h2" fontWeight={700}>آمادگی کاربردهای پیامک</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
        این وضعیت فقط پیش‌شرط‌های پیکربندی محلی را نشان می‌دهد. تأیید قالب یا تحویل پیام توسط SMS.ir هنوز باید جداگانه بررسی شود.
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mt: 2 }}>
        {purposes.map(([key, title]) => {
          const item = readiness?.[key];
          return <Box key={key} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
            <Stack spacing={1} alignItems="flex-start">
              <Typography component="h3" fontWeight={700}>{title}</Typography>
              <Chip size="small" label={item?.ready === true ? 'پیش‌شرط‌ها تکمیل است' : item ? 'آماده نیست' : 'وضعیت نامشخص'}
                color={item?.ready === true ? 'success' : 'default'} />
              {item?.configured !== undefined && <Typography variant="body2">پیکربندی: {item.configured ? 'تکمیل' : 'ناقص'}</Typography>}
              {item?.gateEnabled !== undefined && <Typography variant="body2">مجوز سرور: {item.gateEnabled ? 'فعال' : 'غیرفعال'}</Typography>}
              {purposeFields[key] && <Typography variant="caption" dir="ltr" sx={{ overflowWrap: 'anywhere' }}>{purposeFields[key]}</Typography>}
              {item?.cutoffUtc && <Typography variant="body2">زمان شروع پایش (UTC): <bdi>{item.cutoffUtc}</bdi></Typography>}
              {item?.blockingReasons?.map(reason => <Typography key={reason} variant="body2" color="warning.main">{reasonLabels.get(reason) ?? 'یکی از پیش‌شرط‌های سرور تأیید نشده است.'}</Typography>)}
              {item?.warnings?.map(warning => <Typography key={warning} variant="body2" color="warning.main">{warningLabels.get(warning) ?? 'سازگاری تنظیمات نیازمند بررسی است.'}</Typography>)}
            </Stack>
          </Box>;
        })}
      </Box>
      {!readiness && <Alert severity="info" sx={{ mt: 2 }}>نسخهٔ سرور هنوز جزئیات آمادگی را ارائه نکرده است.</Alert>}
      <Alert severity="info" sx={{ mt: 2 }}>شناسهٔ قالب‌ها در بخش قالب‌ها قابل ثبت است؛ مجوزهای فعال‌سازی، زمان شروع و اطلاعات اتصال از محیط امن سرور مدیریت می‌شوند. هیچ کلید یا شمارهٔ خصوصی نمایش داده نمی‌شود.</Alert>
    </CardContent>
  </Card>;
}
