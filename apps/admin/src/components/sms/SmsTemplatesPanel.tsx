"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  SmsTemplateFields,
  SmsTemplateSettings,
  SmsTemplateSettingsUpdate,
} from "@iranyaragh/contracts";
import type { SmsTemplatesPort } from "@/lib/sms/sms-templates-port";
import {
  SmsNetworkError,
  SmsReauthenticationRequiredError,
  SmsSessionExpiredError,
  SmsVersionConflictError,
} from "@/lib/sms/sms-settings-port";
import { randomUuid } from "@/lib/crypto/random-uuid";
import { onFreshAuthentication } from "@/lib/api/client";

const FIELDS = [
  [
    "otpTemplateId",
    "قالب ورود مشتری",
    "Code",
    "ایرانی یراق — کد ورود شما: [Code]. این کد را در اختیار دیگران قرار ندهید.",
  ],
  [
    "orderPaidTemplateId",
    "قالب پرداخت سفارش",
    "Order",
    "ایرانی یراق — پرداخت سفارش [Order] تأیید شد. جزئیات را در حساب کاربری ببینید.",
  ],
  [
    "shipmentDispatchedTemplateId",
    "قالب ارسال مرسوله",
    "Order",
    "ایرانی یراق — مرسولهٔ سفارش [Order] ارسال شد. وضعیت را در حساب کاربری ببینید.",
  ],
  [
    "shipmentDeliveredTemplateId",
    "قالب تحویل مرسوله",
    "Order",
    "ایرانی یراق — تحویل مرسولهٔ سفارش [Order] ثبت شد. از خرید شما سپاسگزاریم.",
  ],
] as const;
const EXTRA_FIELDS = [[
  "shipmentTrackingTemplateId",
  "قالب اعلام کد رهگیری مرسوله",
  "Order و Tracking",
  "ایرانی یراق — کد رهگیری سفارش [Order]: [Tracking]. جزئیات ارسال را در حساب کاربری ببینید.",
], [
  "orderCancelledTemplateId",
  "قالب لغو سفارش",
  "Order",
  "ایرانی یراق — سفارش [Order] لغو شد. جزئیات را در حساب کاربری ببینید.",
], [
  "orderExpiredTemplateId",
  "قالب پایان مهلت پرداخت سفارش",
  "Order",
  "ایرانی یراق — مهلت پرداخت سفارش [Order] پایان یافت. جزئیات را در حساب کاربری ببینید.",
], [
  "orderReadyTemplateId",
  "قالب آماده‌شدن سفارش",
  "Order",
  "ایرانی یراق — آماده‌سازی سفارش [Order] تکمیل شد. روش دریافت و وضعیت را در حساب کاربری ببینید.",
]] as const;
type ExtraField = typeof EXTRA_FIELDS[number][0];
type ExtraTemplates = Partial<Record<ExtraField, number | null>>;
type TemplateSnapshot = SmsTemplateSettings & ExtraTemplates;
type TemplateUpdate = SmsTemplateSettingsUpdate & ExtraTemplates;
type Values = Record<keyof SmsTemplateFields | ExtraField, string>;

function fieldsFor(snapshot: TemplateSnapshot) {
  // Only send optional fields supported by this server. Omission preserves values.
  return [...FIELDS, ...EXTRA_FIELDS.filter(([field]) => snapshot[field] !== undefined)];
}
const EMPTY: Values = {
  otpTemplateId: "",
  orderPaidTemplateId: "",
  shipmentDispatchedTemplateId: "",
  shipmentDeliveredTemplateId: "",
  shipmentTrackingTemplateId: "",
  orderCancelledTemplateId: "",
  orderExpiredTemplateId: "",
  orderReadyTemplateId: "",
};
const fromSettings = (snapshot: TemplateSnapshot): Values => ({
  ...EMPTY,
  ...Object.fromEntries(fieldsFor(snapshot).map(([field]) => [
    field, snapshot[field] == null ? "" : String(snapshot[field]),
  ])),
});
function parseId(value: string): number | null {
  const normalized = value
    .trim()
    .replace(/[۰-۹]/gu, (char) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(char)))
    .replace(/[٠-٩]/gu, (char) => String("٠١٢٣٤٥٦٧٨٩".indexOf(char)));
  if (normalized === "") return null;
  if (!/^[1-9]\d{0,9}$/u.test(normalized) || Number(normalized) > 9_999_999_999)
    throw new Error("شناسهٔ قالب باید عدد صحیح مثبت باشد.");
  return Number(normalized);
}

export function SmsTemplatesPanel({
  service,
  onSaved,
}: {
  service: SmsTemplatesPort;
  onSaved?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<TemplateSnapshot | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [expired, setExpired] = useState(false);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const pending = useRef<TemplateUpdate | null>(null);
  useEffect(() => onFreshAuthentication(() => {
    setReauth(false);
    setExpired(false);
    setError("تأیید مجدد انجام شد؛ برای ذخیره، درخواست را دوباره ارسال کنید.");
  }), []);

  const showError = useCallback((cause: unknown) => {
    if (
      cause instanceof SmsSessionExpiredError ||
      cause instanceof SmsReauthenticationRequiredError
    ) {
      setReauth(true);
      setExpired(cause instanceof SmsSessionExpiredError);
      setError(cause instanceof SmsReauthenticationRequiredError
        ? "برای ذخیرهٔ قالب‌ها تأیید تازهٔ دومرحله‌ای لازم است؛ فرم شما حفظ شده است."
        : "نشست شما معتبر نیست؛ دوباره وارد شوید.");
    } else if (cause instanceof SmsNetworkError) {
      setError(
        "ارتباط قطع شد؛ نتیجهٔ ذخیره مشخص نیست. با همان درخواست دوباره تلاش کنید.",
      );
    } else if (cause instanceof SmsVersionConflictError) {
      setError(
        "قالب‌ها در جای دیگری تغییر کرده‌اند. اطلاعات را تازه کنید و تغییرات را دوباره اعمال کنید.",
      );
    } else {
      setError(
        cause instanceof Error
          ? cause.message
          : "دریافت یا ذخیرهٔ قالب‌ها انجام نشد.",
      );
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const loaded = await service.getTemplates();
      if (!alive.current) return;
      setSnapshot(loaded);
      setValues(fromSettings(loaded));
      pending.current = null;
    } catch (cause) {
      if (alive.current) {
        if (cause instanceof SmsNetworkError)
          setError(
            "ارتباط با سرور برقرار نشد؛ دریافت قالب‌ها را دوباره امتحان کنید.",
          );
        else showError(cause);
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [service, showError]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!snapshot || inFlight.current || reauth) return;
    let payload: TemplateUpdate;
    try {
      payload = pending.current ?? {
        expectedVersion: snapshot.version,
        idempotencyKey: randomUuid(),
        ...(Object.fromEntries(
          fieldsFor(snapshot).map(([field]) => [field, parseId(values[field])]),
        ) as SmsTemplateFields),
      };
    } catch (cause) {
      showError(cause);
      return;
    }
    const configured = fieldsFor(snapshot).map(([field]) => payload[field]).filter(
      (value) => value != null,
    );
    if (new Set(configured).size !== configured.length) {
      setError("برای هر نوع پیام، شناسهٔ قالب جداگانه وارد کنید.");
      return;
    }
    pending.current = payload;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setSuccess(false);
    try {
      const saved = await service.updateTemplates(payload);
      if (!alive.current) return;
      pending.current = null;
      setSnapshot(saved);
      setValues(fromSettings(saved));
      setSuccess(true);
      onSaved?.();
    } catch (cause) {
      if (!alive.current) return;
      if (!(cause instanceof SmsNetworkError)) pending.current = null;
      showError(cause);
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const unchanged =
    snapshot &&
    fieldsFor(snapshot).every(([field]) => values[field] === fromSettings(snapshot)[field]);

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          قالب‌های SMS.ir
        </Typography>
        <Alert severity="info" sx={{ my: 2 }}>
          شناسهٔ قالب‌های تأییدشده را اینجا وارد کنید. ذخیرهٔ شناسه‌ها پیامکی
          ارسال نمی‌کند و سرویس پیامک را فعال نمی‌کند؛ کلید API در تنظیمات خصوصی
          سرور می‌ماند.
        </Alert>
        {loading ? (
          <Skeleton height={200} />
        ) : (
          <>
            {error ? (
              <Alert severity="error" role="alert" sx={{ mb: 2 }}>
                {error}
              </Alert>
            ) : null}
            {success ? (
              <Alert severity="success" role="status" sx={{ mb: 2 }}>
                شناسه‌های قالب ذخیره شدند؛ تأیید provider و دریافت واقعی پیامک
                همچنان باید بررسی شوند.
              </Alert>
            ) : null}
            {expired ? <Button component={Link} href="/login">ورود مجدد به پنل</Button> : null}
            {snapshot ? (
              <Box component="form" onSubmit={save}>
                <Stack spacing={3}>
                  {fieldsFor(snapshot).map(([field, label, parameter, copy]) => (
                    <Box key={field}>
                      <TextField
                        fullWidth
                        label={label}
                        value={values[field]}
                        disabled={busy || reauth}
                        slotProps={{
                          htmlInput: {
                            inputMode: "numeric",
                            maxLength: 10,
                            dir: "ltr",
                          },
                        }}
                        helperText={field === "shipmentTrackingTemplateId"
                          ? "اختیاری؛ دو متغیر دقیق Order و Tracking، هرکدام حداکثر ۲۵ نویسه. خالی یا قابلیت غیرفعال: استفاده از قالب عادی ارسال مرسوله. ذخیرهٔ شناسه به‌تنهایی قابلیت رهگیری پیامکی را فعال نمی‌کند."
                          : EXTRA_FIELDS.some(([extra]) => extra === field)
                            ? "اختیاری؛ متغیر دقیق Order حداکثر ۲۵ نویسه. خالی یعنی پیامک این وضعیت ارسال نمی‌شود. ذخیرهٔ شناسه به‌تنهایی قابلیت را فعال نمی‌کند."
                            : `متغیر الزامی: ${parameter}؛ خالی یعنی هنوز تنظیم نشده است.`}
                        onChange={(event) => {
                          pending.current = null;
                          setSuccess(false);
                          setValues((current) => ({
                            ...current,
                            [field]: event.target.value,
                          }));
                        }}
                      />
                      <Typography
                        variant="caption"
                        component="p"
                        sx={{ mt: 1 }}
                      >
                        {copy}
                      </Typography>
                    </Box>
                  ))}
                  <Typography variant="caption">
                    متن‌ها پیشنهادی‌اند. متغیرها را در پنل SMS.ir اضافه و تعریف
                    تأییدشده را از نظر نام و بزرگی و کوچکی حروف متغیرها تطبیق دهید.
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={busy || reauth || Boolean(unchanged)}
                    >
                      {busy ? "در حال ذخیره..." : "ذخیرهٔ قالب‌ها"}
                    </Button>
                    <Button
                      onClick={() => {
                        setSuccess(false);
                        void load();
                      }}
                      disabled={busy}
                    >
                      بارگذاری مجدد قالب‌ها
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            ) : (
              <Button onClick={() => void load()}>
                تلاش مجدد دریافت قالب‌ها
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
