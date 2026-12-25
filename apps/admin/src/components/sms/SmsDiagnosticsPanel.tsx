'use client';

import type { SmsDiagnostics } from '@iranyaragh/contracts';
import { Alert, Box, Card, CardContent, Divider, Typography } from '@mui/material';
import { StatusChip } from '@/components/ui/StatusChip';
import { formatDateTime, smsLabels } from '@/lib/sms/sms-labels';

type DeliveryReports = { windowHours: number; accepted: number; handsetDelivered: number; carrierAccepted: number; pending: number; failed: number; unknown: number };
type DiagnosticsWithReports = SmsDiagnostics & { deliveryReports?: DeliveryReports };
export type SmsDiagnosticsPanelProps = {
  diagnostics: DiagnosticsWithReports | null;
  deliveryStatusEnabled?: boolean;
};
const number = new Intl.NumberFormat('fa-IR');
function validReports(value: DeliveryReports | undefined): value is DeliveryReports {
  if (!value || !Number.isSafeInteger(value.windowHours) || value.windowHours <= 0 || !Number.isSafeInteger(value.accepted) || value.accepted < 0) return false;
  const categories = [value.handsetDelivered, value.carrierAccepted, value.pending, value.failed, value.unknown];
  return categories.every(item => Number.isSafeInteger(item) && item >= 0) && categories.reduce((sum, item) => sum + item, 0) === value.accepted;
}

export function SmsDiagnosticsPanel({ diagnostics, deliveryStatusEnabled }: SmsDiagnosticsPanelProps) {
  if (!diagnostics) return null;
  const health = smsLabels.health(diagnostics.providerHealth);
  const circuit = smsLabels.circuit(diagnostics.circuitState);
  const delivery = diagnostics.deliveryReports;

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          تشخیص فنی
        </Typography>
        <Divider sx={{ my: 2 }} />

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <StatusChip label={`سلامت: ${health.label}`} tone={health.tone} />
          <StatusChip label={`مدار: ${circuit.label}`} tone={circuit.tone} />
        </Box>

        <Box
          component="dl"
          sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, m: 0 }}
        >
          <SummaryItem term="آخرین پذیرش ارائه‌دهنده" value={formatDateTime(diagnostics.lastSuccessfulSendAt)} />
          <SummaryItem term="آخرین خطای رخ‌داده" value={smsLabels.errorClass(diagnostics.lastErrorClass)} />
        </Box>
        <Divider sx={{ my: 2 }} />
        <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: 1 }}>گزارش وضعیت تحویل پیامک‌ها</Typography>
        {deliveryStatusEnabled === true ? <Typography variant="body2" sx={{ mb: 2 }}>استعلام وضعیت تحویل در سرور فعال است.</Typography>
          : <Typography variant="body2" sx={{ mb: 2 }}>فعال بودن استعلام وضعیت تحویل تأیید نشده است.</Typography>}
        {validReports(delivery) ? <>
          <Typography variant="caption">آمار تجمیعی {number.format(delivery.windowHours)} ساعت اخیر، فقط پیام‌های تحت پایش</Typography>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mt: 2, mb: 2 }}>
            <SummaryItem term="پذیرفته‌شده توسط سرویس" value={number.format(delivery.accepted)} />
            <SummaryItem term="تحویل تأییدشده به گوشی" value={number.format(delivery.handsetDelivered)} />
            <SummaryItem term="پذیرفته‌شده توسط اپراتور (نه گوشی)" value={number.format(delivery.carrierAccepted)} />
            <SummaryItem term="در انتظار گزارش" value={number.format(delivery.pending)} />
            <SummaryItem term="ناموفق طبق گزارش سرویس" value={number.format(delivery.failed)} />
            <SummaryItem term="وضعیت تحویل نامشخص" value={number.format(delivery.unknown)} />
          </Box>
          <Alert severity="info">پذیرش درخواست توسط SMS.ir یا اپراتور به معنی تحویل به گوشی نیست. وضعیت نامشخص به‌صورت خودکار دوباره ارسال نمی‌شود.</Alert>
        </> : <Alert severity="info">آمار معتبر گزارش تحویل در دسترس نیست. از اطلاعات ارجاع موفق نمی‌توان تحویل به گوشی را نتیجه گرفت.</Alert>}
      </CardContent>
    </Card>
  );
}

function SummaryItem({ term, value }: { term: string; value: string }) {
  return (
    <Box>
      <Typography component="dt" variant="caption" color="text.secondary">
        {term}
      </Typography>
      <Typography component="dd" variant="body2" sx={{ fontWeight: 700, mt: 0.25, mb: 0, direction: 'ltr' }}>
        {value}
      </Typography>
    </Box>
  );
}