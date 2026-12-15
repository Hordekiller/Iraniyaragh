import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LockKeyhole, MessageSquareText, Send } from 'lucide-react'
import { useAuth } from '../../state/auth-context'

type ChatMessage = { id: string; createdAt: string; content: string; sender: 'CUSTOMER' | 'OPERATOR' }
const endpoint = '/api/v1/customers/me/support-chat'

export function SupportChatPanel() {
  const auth = useAuth()
  if (auth.state.phase !== 'authenticated' || !auth.state.principal) {
    return <div className="support-chat-signin"><span className="support-hub-icon"><LockKeyhole size={22} aria-hidden="true" /></span><h4>برای گفت‌وگو وارد حساب شوید</h4><p>با شمارهٔ همراه وارد شوید تا پیام‌ها و پاسخ‌ها در حساب خودتان بمانند.</p><button className="support-chat-send" type="button" onClick={auth.open}>ورود به حساب</button></div>
  }
  return <SignedInChat key={auth.identityVersion} request={auth.request} />
}

function SignedInChat({ request }: { request: ReturnType<typeof useAuth>['request'] }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [value, setValue] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [readError, setReadError] = useState(false)
  const attempt = useRef<{ clientKey: string; content: string } | null>(null)
  const revision = useRef(0)
  const sending = useRef(false)
  const transcript = useRef<HTMLUListElement>(null)
  const lastMessageId = messages.at(-1)?.id
  useEffect(() => {
    const list = transcript.current
    if (list) list.scrollTop = list.scrollHeight
  }, [lastMessageId])
  useEffect(() => {
    let alive = true
    let reading = false
    const principalRequest = request.forCurrentPrincipal()
    const refresh = async () => {
      if (reading || sending.current) return
      reading = true
      const version = revision.current
      try {
        const response = await principalRequest<{ messages: ChatMessage[] }>(endpoint)
        if (!alive || version !== revision.current) return
        setMessages(response.data.messages)
        setReady(true)
        setReadError(false)
      } catch {
        if (alive && version === revision.current) setReadError(true)
      } finally {
        reading = false
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 10000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [request])
  async function send(event: FormEvent) {
    event.preventDefault()
    const content = value.trim()
    if (!content || sending.current || !ready) return
    sending.current = true
    revision.current += 1
    setBusy(true)
    if (attempt.current?.content !== content) {
      attempt.current = { clientKey: globalThis.crypto.randomUUID(), content }
    }
    try {
      const result = await request.forCurrentPrincipal()<{ message: ChatMessage }>(endpoint, { json: attempt.current })
      setMessages(previous => previous.some(message => message.id === result.data.message.id) ? previous : [...previous, result.data.message])
      setValue('')
      attempt.current = null
      setStatus('پیام در وب‌سایت ثبت شد.')
    } catch {
      setStatus('ثبت پیام تأیید نشد. می‌توانید دوباره تلاش کنید.')
    } finally {
      revision.current += 1
      sending.current = false
      setBusy(false)
    }
  }
  return <div className="support-chat">
    {messages.length > 0 ? <ul ref={transcript} className="support-chat-transcript" aria-label="پیام‌های پشتیبانی" aria-live="polite" aria-relevant="additions">{messages.map(message => <li key={message.id} className={`support-chat-bubble support-chat-${message.sender === 'CUSTOMER' ? 'customer' : 'operator'}`}><strong>{message.sender === 'CUSTOMER' ? 'شما' : 'پشتیبانی'}</strong>{message.content}</li>)}</ul> : <div className="support-chat-empty"><MessageSquareText size={24} aria-hidden="true" /><p>{ready ? 'اولین پیام رو شما بفرستید.' : readError ? 'گفت‌وگو بارگیری نشد.' : 'در حال دریافت گفت‌وگو…'}</p></div>}
    <form onSubmit={send} className="support-chat-composer">
      <label htmlFor="support-chat-draft" className="sr-only">پیام پشتیبانی</label>
      <div className="support-chat-compose-row">
        <textarea id="support-chat-draft" placeholder="پیام‌تان را بنویسید…" rows={2} maxLength={2000} value={value} onChange={event => setValue(event.target.value)} disabled={!ready || busy} />
        <button type="submit" className="support-chat-send" aria-label="ثبت پیام" disabled={!ready || busy || !value.trim()}><Send size={20} aria-hidden="true" /></button>
      </div>
      <p className="support-chat-privacy">رمز، کد پیامکی یا اطلاعات کارت بانکی را وارد نکنید.</p>
      <p role="status" className="support-chat-status">{readError ? 'پیام‌ها دریافت نشدند. از راه‌های تماس زیر استفاده کنید.' : status}</p>
    </form>
  </div>
}
