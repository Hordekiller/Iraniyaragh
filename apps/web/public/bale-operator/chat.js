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
  let generation = ''
  let episode = 0
  let closed = false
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
  /** @type {{text:string,expectedRevision:string,expectedGeneration:string,clientMessageId:string}|null} */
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
  // An episode is one verified customer contact on a reusable conversation ID.
  // Never carry private details or an unsent reply into a different episode.
  function scrub() {
    episode++
    generation = ''
    ready = false
    sending = false
    pending = false
    pinging = false
    lastPing = 0
    lastTyped = 0
    revision = ''
    draftRevision = ''
    acknowledged = ''
    changed = false
    older = ''
    attempt = null
    messages = []
    draft.value = ''
    contact.replaceChildren()
    log.replaceChildren()
    errors.replaceChildren()
    showTyping(false)
    history.scrollTop = 0
    clearTimeout(poll)
    controls()
  }
  /** @param {unknown} reason */
  function close(reason) {
    if (closed || scope.aborted) return
    closed = true
    version++
    clearInterval(timer)
    scrub()
    main.replaceChildren(status(failure(reason), true))
  }
  /** @param {number} requestEpisode */
  function currentEpisode(requestEpisode) {
    return !scope.aborted && !closed && requestEpisode === episode
  }
  /** @param {unknown} reason */
  function gone(reason) {
    return reason instanceof PanelError && reason.status === 404
  }
  // An indicator only, not a lock. No keystroke or draft content is sent.
  async function presence(typing = true) {
    if (!ready || !generation || pinging || scope.aborted || closed || (typing && Date.now() - lastPing < 5000)) return
    const requestEpisode = episode
    lastPing = Date.now()
    pinging = true
    try {
      /** @type {{peerTyping:boolean}} */
      const info = await send(path + '/presence', 'POST', { typing, expectedGeneration: generation })
      if (currentEpisode(requestEpisode)) showTyping(info.peerTyping)
    } catch (reason) {
      if (!currentEpisode(requestEpisode)) return
      if (gone(reason)) close(reason)
      else showTyping(false)
    } finally {
      if (currentEpisode(requestEpisode)) pinging = false
    }
  }
  draft.addEventListener('input', () => {
    if (!ready || closed || scope.aborted) return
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
  /** @param {import('../../src/types/bale-operator').Message} message */
  function privateImage(message) {
    const box = el('div', 'private-support-image')
    const requestEpisode = episode
    let pendingImage = false
    const open = button('مشاهده تصویر خصوصی', 'quiet', async () => {
      if (!currentEpisode(requestEpisode) || !box.isConnected || pendingImage) return
      pendingImage = true
      open.disabled = true
      const state = status('در حال دریافت تصویر…')
      box.append(state)
      try {
        /** @type {{mime:string,imageBase64:string}} */
        const data = await send(path + '/images/' + idPath(message.id))
        if (!currentEpisode(requestEpisode) || !box.isConnected) return
        if (data.mime !== 'image/jpeg' || data.imageBase64.length > 349528 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.imageBase64)) throw new PanelError(0)
        const bytes = Uint8Array.from(atob(data.imageBase64), char => char.charCodeAt(0))
        if (!bytes.length || bytes.length > 256 * 1024) throw new PanelError(0)
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
        try {
          if (!currentEpisode(requestEpisode) || !box.isConnected) return
          if (image.width > 1024 || image.height > 1024) throw new PanelError(0)
          const canvas = el('canvas', 'private-support-image-canvas')
          canvas.width = image.width
          canvas.height = image.height
          canvas.setAttribute('role', 'img')
          canvas.setAttribute('aria-label', 'تصویر خصوصی مشتری')
          const context = canvas.getContext('2d')
          if (!context) throw new PanelError(0)
          context.drawImage(image, 0, 0)
          box.replaceChildren(canvas)
        } finally { image.close() }
      } catch (reason) {
        if (!currentEpisode(requestEpisode) || !box.isConnected) return
        if (gone(reason)) { state.textContent = 'تصویر دیگر در دسترس نیست.' }
        else state.textContent = failure(reason)
      } finally {
        pendingImage = false
        open.disabled = false
      }
    })
    box.append(open)
    return box
  }
  /** @param {Thread} thread @param {boolean} previous */
  function render(thread, previous) {
    if (!thread || thread.id !== id || !thread.revision || !Array.isArray(thread.messages)
      || typeof thread.generation !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(thread.generation)) {
      close(new PanelError(0))
      return
    }
    if (previous && thread.generation !== generation) {
      close(new PanelError(404))
      return
    }
    if (generation && thread.generation !== generation) scrub()
    generation = thread.generation
    const first = !ready
    const oldHeight = history.scrollHeight
    const bottom = oldHeight - history.clientHeight - history.scrollTop <= 48
    if (first) {
      contact.replaceChildren(el('strong', '', thread.name || 'مشتری'), field('شماره تماس', thread.mobile, true))
      ready = true
    }
    const seen = new Set(messages.map(m => m.id))
    const additions = thread.messages.filter(m => !seen.has(m.id))
    if (thread.imagesAvailable !== true) log.querySelectorAll('.private-support-image').forEach(node => node.remove())
    const nodes = additions.map(m => {
      const node = messageCard(m, slot)
      if (thread.imagesAvailable === true && m.hasImage) node.append(privateImage(m))
      return node
    })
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
    if (pending || scope.aborted || sending || closed || (previous && !older)) return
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
      if (gone(reason)) {
        close(reason)
        return
      }
      if (!ready) contact.replaceChildren()
      showTyping(false)
      if (!attempt) errors.replaceChildren(status(failure(reason), true), button('تلاش دوباره', 'quiet', () => refresh(previous)))
      delay = Math.max(15000, reason instanceof PanelError ? reason.wait : 0)
    } finally {
      if (!scope.aborted && request === version) {
        pending = false
        controls()
      }
    }
    if (!scope.aborted && !closed) poll = window.setTimeout(() => refresh(), delay)
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const text = draft.value.trim()
    if (!text || text.length > 2000 || !ready || !generation || sending || scope.aborted || closed) return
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
    const requestEpisode = episode
    let retry = true
    try {
      attempt ??= { expectedRevision: sentRevision, expectedGeneration: generation, text, clientMessageId: crypto.randomUUID() }
      /** @type {{message:import('../../src/types/bale-operator').Message}} */
      const result = await send(path + '/replies', 'POST', attempt)
      if (!currentEpisode(requestEpisode)) return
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
      if (!currentEpisode(requestEpisode)) return
      if (gone(reason)) {
        close(reason)
        return
      }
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
      if (currentEpisode(requestEpisode)) {
        sending = false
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
    version++
    clearInterval(timer)
    scrub()
  }, { once: true })
  void refresh()
}
