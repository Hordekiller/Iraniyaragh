// @ts-check
import { el, button, status, field, idPath, messageCard, operator } from './view.js'
import { failure, PanelError } from './network.js'
/** @typedef {import('../../src/types/bale-operator').Thread} Thread */

/**
 * One live poll at a time; the delayed refresh timer belongs to this view only.
 * @param {HTMLElement} main @param {string} id @param {import('../../src/types/bale-operator').Slot} slot
 * @param {import('../../src/types/bale-operator').FetchPanel} send @param {AbortSignal} scope
 */
export function openChat(main, id, slot, send, scope) {
  const path = '/support/' + idPath(id)
  const contact = el('div', 'contact')
  const history = el('section', 'history')
  history.setAttribute('aria-label', 'پیام‌های گفت‌وگو')
  const log = el('div', 'log')
  log.setAttribute('role', 'log')
  const activity = el('p', 'presence')
  activity.setAttribute('role', 'status')
  const errors = el('div')
  const form = el('form', 'composer')
  const draft = el('textarea')
  draft.rows = 2
  draft.maxLength = 2000
  draft.placeholder = 'پاسخ به مشتری…'
  draft.setAttribute('aria-label', 'متن پاسخ')
  draft.autocomplete = 'off'
  draft.spellcheck = false
  draft.disabled = true
  const submit = button('ارسال', 'primary', () => {})
  submit.type = 'submit'
  submit.disabled = true
  form.append(draft, submit)
  let revision = ''
  let draftRevision = ''
  let changed = false
  let acknowledged = ''
  let sending = false
  let ready = false
  let pending = false
  let older = ''
  let pinging = false
  let lastTyped = 0
  let lastPing = 0
  let version = 0
  /** @type {import('../../src/types/bale-operator').Message[]} */
  let messages = []
  /** @type {{text:string,expectedRevision:string,clientMessageId:string}|null} */
  let attempt = null
  let poll = 0
  const prev = button('پیام‌های پیشین', 'quiet', () => refresh(true))
  prev.hidden = true
  history.append(prev, log)
  const pane = el('div', 'chat')
  pane.append(contact, history, activity, errors, form)
  contact.append(status('در حال دریافت گفت‌وگو…'))
  main.classList.add('active-chat')
  main.replaceChildren(pane)
  function controls() {
    submit.disabled = !ready || !draft.value.trim() || sending
    draft.disabled = !ready || sending
    prev.hidden = !older
    prev.disabled = sending || pending
    submit.textContent = sending ? 'ارسال…' : changed && !attempt ? (acknowledged === revision ? 'ارسال پاسخ تکمیلی' : 'بررسی پاسخ جدید') : attempt ? 'تلاش دوباره' : 'ارسال'
  }
  /** @param {boolean} typing */
  function showTyping(typing) {
    activity.textContent = typing ? operator(slot === 1 ? 2 : 1) + ' در حال نوشتن است. شما هم می‌توانید پاسخ دهید.' : ''
  }
  // An indicator only, not a lock. No keystroke or draft content is sent.
  async function presence(typing = true) {
    if (!ready || pinging || scope.aborted || (typing && Date.now() - lastPing < 5000)) return
    lastPing = Date.now()
    pinging = true
    try {
      /** @type {{peerTyping:boolean}} */
      const info = await send(path + '/presence', 'POST', { typing })
      if (!scope.aborted) showTyping(info.peerTyping)
    } catch { if (!scope.aborted) showTyping(false) }
    finally { pinging = false }
  }
  draft.addEventListener('input', () => {
    lastTyped = Date.now()
    if (!draft.value.trim()) {
      draftRevision = ''
      changed = false
      errors.replaceChildren()
    } else if (!draftRevision) draftRevision = revision
    if (attempt && draft.value.trim() !== attempt.text) attempt = null
    controls()
    if (draft.value.trim()) void presence()
  })
  /** @param {Thread} thread @param {boolean} previous */
  function render(thread, previous) {
    if (thread.id !== id || !thread.revision || !Array.isArray(thread.messages)) throw new PanelError(0)
    const first = !ready
    const oldHeight = history.scrollHeight
    const bottom = oldHeight - history.clientHeight - history.scrollTop <= 48
    if (first) {
      contact.replaceChildren(el('strong', '', thread.name || 'مشتری'), field('شماره تماس', thread.mobile, true))
      ready = true
    }
    const seen = new Set(messages.map(m => m.id))
    const additions = thread.messages.filter(m => !seen.has(m.id))
    const nodes = additions.map(m => messageCard(m, slot))
    if (previous) {
      messages = [...additions, ...messages]
      log.prepend(...nodes)
      older = thread.nextBefore || ''
    } else {
      if (draft.value.trim() && draftRevision !== thread.revision && !attempt) {
        changed = true
        errors.replaceChildren(status('پیام تازه رسیده است. قبل از ارسال، آخرین پاسخ را بخوانید.', true))
      }
      revision = thread.revision
      if (first && !messages.length) older = thread.nextBefore || ''
      messages = [...messages, ...additions]
      log.append(...nodes)
    }
    showTyping(thread.peerTyping)
    controls()
    if (previous) history.scrollTop += history.scrollHeight - oldHeight
    else if (bottom || first) history.scrollTop = history.scrollHeight
  }
  async function refresh(previous = false) {
    if (pending || scope.aborted || sending) return
    pending = true
    prev.disabled = true
    const request = ++version
    let delay = 5500
    clearTimeout(poll)
    try {
      /** @type {Thread} */
      const thread = await send(path + (previous ? '?before=' + encodeURIComponent(older) : ''))
      if (scope.aborted || request !== version) return
      if (!changed && !attempt) errors.replaceChildren()
      render(thread, previous)
    } catch (reason) {
      if (scope.aborted || request !== version) return
      if (!ready) contact.replaceChildren()
      showTyping(false)
      if (!attempt) errors.replaceChildren(status(failure(reason), true), button('تلاش دوباره', 'quiet', () => refresh(previous)))
      if (reason instanceof PanelError && reason.status === 404) {
        main.replaceChildren(status(failure(reason), true))
        return
      }
      delay = Math.max(15000, reason instanceof PanelError ? reason.wait : 0)
    } finally {
      if (!scope.aborted && request === version) {
        pending = false
        controls()
      }
    }
    if (!scope.aborted) poll = window.setTimeout(() => refresh(), delay)
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const text = draft.value.trim()
    if (!text || text.length > 2000 || !ready || sending || scope.aborted) return
    if (changed && !attempt && acknowledged !== revision) {
      acknowledged = revision
      history.scrollTop = history.scrollHeight
      errors.replaceChildren(status('آخرین پیام را بررسی کنید. اگر هنوز به پاسخ شما نیاز است، «ارسال پاسخ تکمیلی» را بزنید.'))
      controls()
      return
    }
    version++
    pending = false
    sending = true
    clearTimeout(poll)
    controls()
    // A changed-thread button is an explicit second send decision after a visible new reply.
    const sentRevision = changed ? revision : draftRevision || revision
    let retry = true
    try {
      attempt ??= { expectedRevision: sentRevision, text, clientMessageId: crypto.randomUUID() }
      /** @type {{message:import('../../src/types/bale-operator').Message}} */
      const result = await send(path + '/replies', 'POST', attempt)
      if (scope.aborted) return
      if (!result.message?.id) throw new PanelError(0)
      draft.value = ''
      draftRevision = ''
      changed = false
      acknowledged = ''
      attempt = null
      if (!messages.some(m => m.id === result.message.id)) {
        messages.push(result.message)
        log.append(messageCard(result.message, slot))
        history.scrollTop = history.scrollHeight
      }
      errors.replaceChildren()
    } catch (reason) {
      if (scope.aborted) return
      if (reason instanceof PanelError && reason.status === 409) {
        attempt = null
        changed = true
        acknowledged = ''
        ready = false
        errors.replaceChildren(status('گفت‌وگو تغییر کرد. پیام جدید را بخوانید و در صورت نیاز پاسخ خود را بفرستید.', true))
      } else {
        const uncertain = !(reason instanceof PanelError) || reason.status === 0 || reason.status >= 500
        const title = uncertain ? 'نتیجه ارسال مشخص نیست. برای همان پاسخ «تلاش دوباره» را بزنید.' : failure(reason)
        errors.replaceChildren(status(title, true))
        retry = false
      }
    } finally {
      sending = false
      if (!scope.aborted) {
        controls()
        if (retry) void refresh()
        else poll = window.setTimeout(() => refresh(), 6000)
      }
    }
  })
  const timer = window.setInterval(() => {
    if (draft.value.trim() && Date.now() - lastTyped < 7500) void presence()
  }, 5000)
  scope.addEventListener('abort', () => {
    clearTimeout(poll)
    clearInterval(timer)
    draft.value = ''
    messages = []
    attempt = null
  }, { once: true })
  void refresh()
}
