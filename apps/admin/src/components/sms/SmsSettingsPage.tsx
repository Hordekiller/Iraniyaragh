'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Alert, Box, Button, Skeleton } from '@mui/material';
import { KeySquare, MessageSquareText } from 'lucide-react';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { resolveSmsSettingsService, isSmsSettingsFixtureEnabled } from '@/lib/sms/sms-settings-guard';
import { useSmsSettings } from '@/lib/sms/use-sms-settings';
import { getAccessToken } from '@/lib/auth/token-store';
import { SmsTemplatesPanel } from './SmsTemplatesPanel';
import type { SmsTemplatesPort } from '@/lib/sms/sms-templates-port';
import { SmsSettingsSummary } from './SmsSettingsSummary';
import { SmsSettingsForm, type SmsSettingsUpdatePatch } from './SmsSettingsForm';
import { SmsSecretPanel } from './SmsSecretPanel';
import { SmsActionsPanel } from './SmsActionsPanel';
import { SmsReadinessPanel } from './SmsReadinessPanel';
import { SmsDiagnosticsPanel } from './SmsDiagnosticsPanel';

export function SmsSettingsPage() {
  return (
    <FeedbackProvider>
      <SmsSettingsContent />
    </FeedbackProvider>
  );
}

function SmsSettingsContent() {
  const service = useMemo(
    () => resolveSmsSettingsService(() => getAccessToken()),
    [],
  );
  const model = useSmsSettings({ service });
  const fixture = isSmsSettingsFixtureEnabled();

  return (
    <Box>
      <PageHeader
        eyebrow="سیستم / اعلان‌ها"
        title="تنظیمات سرویس پیامک"
        description="مدیریت قالب‌ها، آمادگی پیامک‌های تراکنشی و آزمایش کنترل‌شدهٔ سرویس."
        breadcrumbs={[{ label: 'تنظیمات', href: '/settings' }, { label: 'سرویس پیامک' }]}
      />

      {fixture ? (
        <Alert severity="info" sx={{ mb: 3 }}>
          این صفحه هم‌اکنون بر اساس فیکسچر قطعی (NEXT_PUBLIC_SMS_SETTINGS_FIXTURE=true) نمایش داده می‌شود و پس از
          اتصال API واقعی، دادهٔ زندهٔ همان سرویس جایگزین خواهد شد.
        </Alert>
      ) : null}

      {model.requireReauth ? (
        <EmptyState
          icon={<KeySquare size={30} />}
          title={model.reauthReason === 'fresh' ? 'تأیید مجدد عملیات حساس' : 'نشست شما منقضی شده است'}
          description={model.reauthReason === 'fresh' ? 'نشست شما فعال است؛ پس از تأیید دومرحله‌ای در همین صفحه، عملیات را دوباره ارسال کنید.' : 'برای ادامهٔ مدیریت سرویس پیامک، لازم است دوباره با حساب مدیریتی خود وارد شوید.'}
          action={model.reauthReason === 'expired' ? <Button variant="contained" href="/login" component={Link}>ورود مجدد به پنل</Button> : undefined}
        />
      ) : null}

      {model.status === 'loading' && !model.requireReauth ? (
        <Box sx={{ display: 'grid', gap: 3 }}>
          <Skeleton height={128} />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 3 }}>
            <Skeleton height={360} />
            <Skeleton height={300} />
          </Box>
        </Box>
      ) : null}

      {model.status === 'error' && !model.requireReauth ? (
        <EmptyState
          icon={<MessageSquareText size={30} />}
          title="نمایش تنظیمات سرویس پیامک ممکن نیست"
          description={model.loadError ?? 'خطای غیرمنتظره سامانه.'}
          action={
            <Button variant="contained" onClick={() => void model.reload()}>
              تلاش مجدد
            </Button>
          }
        />
      ) : null}

      {model.status === 'ready' && model.snapshot ? (
        <Box sx={{ display: 'grid', gap: 3 }}>
          <SmsSettingsSummary snapshot={model.snapshot} diagnostics={model.diagnostics} />
          <SmsReadinessPanel readiness={model.snapshot.purposeReadiness} />
          {'getTemplates' in service && 'updateTemplates' in service ?
            <SmsTemplatesPanel service={service as SmsTemplatesPort} onSaved={() => void model.refreshConfiguration()} /> : null}

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 3 }}>
            <SmsSettingsForm
              snapshot={model.snapshot}
              busy={model.busy === 'save'}
              onSubmit={(patch: SmsSettingsUpdatePatch) => model.save(patch)}
            />
            <SmsSecretPanel
              snapshot={model.snapshot}
              busy={model.busy === 'rotate' || model.busy === 'clear'}
              onRotate={(secret) => model.rotate(secret)}
              onClear={model.clear}
            />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 3 }}>
            <SmsActionsPanel
              busy={model.busy}
              lastValidation={model.lastValidation}
              lastOutcome={model.lastOutcome}
              onValidate={model.validateNow}
              onTestSend={model.testSend}
              testReady={model.snapshot.secretBackend === 'read_only' ? model.snapshot.purposeReadiness?.testSend?.ready === true : undefined}
            />
            <SmsDiagnosticsPanel diagnostics={model.diagnostics} deliveryStatusEnabled={model.snapshot.settings.deliveryStatusEnabled} />
          </Box>
        </Box>
      ) : null}
    </Box>
  );
}
