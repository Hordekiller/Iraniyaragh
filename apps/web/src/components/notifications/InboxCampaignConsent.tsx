import { useEffect, useRef, useState } from 'react'
import type { InboxCampaignConsent as Consent } from '@iranyaragh/contracts'
import { useAuth } from '../../state/auth-context'

const path = '/api/v1/notifications/campaigns/me'

export function InboxCampaignConsent() {
  const { request } = useAuth()
  const [consent, setConsent] = useState<Consent>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const pending = useRef<{ enabled: boolean; key: string } | undefined>(undefined)
  const running = useRef(false)
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL

  useEffect(() => {
    let current = true
    void request.forCurrentPrincipal()<Consent>(path, { baseUrl, credentials: 'include' }).then(({ data }) => {
      if (current) setConsent(data)
    }, () => { if (current) setError(true) })
    return () => { current = false }
  }, [baseUrl, reload, request])

  async function update(enabled: boolean) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(false)
    const command = pending.current?.enabled === enabled ? pending.current : { enabled, key: `campaign-consent-${crypto.randomUUID()}` }
    pending.current = command
    try {
      const { data } = await request.forCurrentPrincipal()<Consent>(path, {
        baseUrl, credentials: 'include', method: 'PUT', json: { enabled }, headers: { 'Idempotency-Key': command.key },
      })
      setConsent(data)
      pending.current = undefined
    } catch {
      setError(true)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return <section className="my-4 rounded-xl border border-slate-200 p-4" aria-label="کمپین‌های فروشگاه">
    {consent && <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
      <input type="checkbox" checked={consent.enabled} disabled={busy} onChange={event => void update(event.target.checked)} />
      دریافت کمپین‌های فروشگاه در صندوق اعلان سایت
    </label>}
    {error && <p role="alert" className="text-sm text-red-800">وضعیت دریافت کمپین تأیید نشد. <button disabled={busy} type="button"
      className="font-bold underline" onClick={() => { setError(false); setReload(value => value + 1) }}>دریافت دوباره</button></p>}
    {!consent && !error && <p role="status" className="text-sm">در حال دریافت تنظیمات کمپین…</p>}
  </section>
}
