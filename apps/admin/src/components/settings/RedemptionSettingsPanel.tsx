import { useState } from 'react';
import type { RedemptionSettings, RedemptionTerms } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';

const path = '/settings/admin/loyalty/redemption';
const digits = (input: string) => input.trim().replace(/[۰-۹]/gu, x => String(x.charCodeAt(0) - 1776))
  .replace(/[٠-٩]/gu, x => String(x.charCodeAt(0) - 1632));
const percentages = Array.from({ length: 10 }, (_, i) => i + 1);
type Submission = { expectedVersion: number; terms: RedemptionTerms };

export function RedemptionSettingsPanel() {
  const [settings, setSettings] = useState<RedemptionSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState<{ key: string; body: Submission }>();
  const terms = settings?.terms;
  async function send(command?: { key: string; body: Submission }) {
    setBusy(true);
    setError(false);
    try {
      const result = await apiFetch<RedemptionSettings>(path, { token: getAccessToken(),
        ...(command && { method: 'PUT', headers: { 'Idempotency-Key': command.key }, body: command.body }) });
      setSettings(result.data);
      setRetry(undefined);
    } catch {
      setError(true);
      setRetry(command);
    } finally { setBusy(false); }
  }
  return <section aria-label="تبدیل امتیاز به تخفیف" className="space-y-4">
    <button type="button" disabled={busy} onClick={() => void send()}>دریافت قواعد تبدیل امتیاز</button>
    {error && <p role="alert">نتیجه تأیید نشد. قواعد را دوباره دریافت کنید یا همان درخواست را تکرار کنید.</p>}
    {retry && <button disabled={busy} onClick={() => void send(retry)}>تکرار همان درخواست</button>}
    {settings && <form key={settings.version} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const text = (key: string) => digits(String(data.get(key)));
      const tiers = percentages.map(percent => {
        const capIrr = text('levelCap' + percent);
        return { percent, points: text('level' + percent), ...(capIrr && { capIrr }) };
      });
      // A cap without its points threshold is not a configured tier.
      if (tiers.some(t => !t.points && t.capIrr)) { setError(true); return; }
      const offered = tiers.filter(t => t.points);
      const stacking = text('stacking');
      if (!offered.length || (stacking !== 'NONE' && stacking !== 'AFTER_PROMOTIONS')) { setError(true); return; }
      void send({ key: 'tier-' + randomUuid(), body: { expectedVersion: settings.version, terms: {
        enabled: data.has('enabled'), tiers: offered, minimumIrr: text('minimum'), capIrr: text('cap'), stacking,
        excludedVariantIds: String(data.get('excluded')).split(/[,،]/u).map(x => x.trim()).filter(Boolean),
        refund: 'MANUAL_REVIEW', earnedExpiry: 'NO_AUTOMATIC_EXPIRY',
      } } });
    }}>
      <fieldset disabled={busy || Boolean(retry)} style={{ display: 'grid', gap: 12 }}>
        <legend>نسخه {settings.version} • {settings.operational ? 'فعال' : 'غیرفعال'}</legend>
        <p>برای هر درصد، امتیاز لازم را بنویسید. گزینه خالی ارائه نمی‌شود. برای هر گزینه می‌توانید سقف اختصاصی تعیین کنید که نباید بیشتر از سقف عمومی باشد. اگر سقف اختصاصی خالی باشد، سقف عمومی اعمال می‌شود. مبلغ تخفیف رو به پایین گرد می‌شود و سقف مبلغ، هزینه امتیاز را کم نمی‌کند.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 8 }}>
          {percentages.map(percent => <div key={percent}>
            <label>امتیاز برای {percent}٪
              <input style={{ width: '100%' }} name={'level' + percent} inputMode="numeric" maxLength={19}
                defaultValue={terms?.tiers.find(t => t.percent === percent)?.points} /></label>
            <label>حداکثر مبلغ برای {percent}٪ (ریال)
              <input style={{ width: '100%' }} name={'levelCap' + percent} inputMode="numeric" maxLength={19}
                defaultValue={terms?.tiers.find(t => t.percent === percent)?.capIrr} /></label>
          </div>)}
        </div>
        <label>حداقل مبلغ کالا به ریال <input name="minimum" required inputMode="numeric" defaultValue={terms?.minimumIrr} /></label>
        <label>سقف تخفیف عمومی به ریال <input name="cap" required inputMode="numeric" defaultValue={terms?.capIrr} /></label>
        <label>ترکیب تخفیف‌ها <select name="stacking" required defaultValue={terms?.stacking ?? ''}>
          <option value="">انتخاب کنید</option><option value="NONE">بدون تخفیف دیگر</option>
          <option value="AFTER_PROMOTIONS">پس از تخفیف‌های دیگر، فقط روی کالا</option>
        </select></label>
        <label>شناسه تنوع‌های مانع تخفیف کل سبد، جدا با ویرگول <input name="excluded" defaultValue={terms?.excludedVariantIds.join(',')} /></label>
        <label><input type="checkbox" name="enabled" defaultChecked={terms?.enabled} /> فعال‌سازی با مجوز سرور</label>
        <label><input type="checkbox" required /> بازپرداخت کامل و جزئی با بررسی دستی امتیاز و بدون انقضای خودکار امتیاز را تأیید می‌کنم.</label>
        <button type="submit">تأیید و ثبت نسخه تبدیل امتیاز</button>
      </fieldset>
    </form>}
  </section>;
}
