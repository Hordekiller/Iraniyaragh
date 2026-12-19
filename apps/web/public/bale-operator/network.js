// @ts-check
export class PanelError extends Error {
  /** @param {number} status @param {number} [wait] */
  constructor(status, wait = 0) {
    super('Panel request failed')
    this.status = status
    this.wait = wait
  }
}

/** @param {unknown} reason */
export function failure(reason) {
  if (reason instanceof PanelError) {
    if (reason.status === 404) return 'این مورد دیگر در دسترس نیست.'
    if (reason.status === 429) return 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.'
    if (reason.status === 400) return 'درخواست معتبر نیست. اطلاعات را بررسی کنید.'
  }
  return 'اطلاعات دریافت نشد. اتصال را بررسی و دوباره تلاش کنید.'
}

const base = '/api/v1/bale/operator'

/** @param {string} token */
export function revoke(token) {
  void fetch(base + '/session', {
    method: 'DELETE', mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'same-origin', keepalive: true, headers: { Authorization: 'Bearer ' + token },
  }).catch(() => { /* Server TTL still applies if the client is offline. */ })
}

/** @param {string} initialToken @param {AbortSignal} active @param {() => void} lock @param {{resumeAt:number}} [gate] */
export function client(initialToken, active, lock, gate = { resumeAt: 0 }) {
  let token = active.aborted ? '' : initialToken
  active.addEventListener('abort', () => { token = '' }, { once: true })
  /** @type {import('../../src/types/bale-operator').FetchPanel} */
  async function send(path, method = 'GET', body) {
    if (active.aborted || document.hidden) throw new PanelError(401)
    if (Date.now() < gate.resumeAt) throw new PanelError(429, gate.resumeAt - Date.now())
    const request = new AbortController()
    const abort = () => request.abort()
    active.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(abort, 12000)
    try {
      const response = await fetch(base + path, {
        method, signal: request.signal, credentials: 'omit', mode: 'same-origin',
        cache: 'no-store', redirect: 'error', referrerPolicy: 'same-origin',
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (response.status === 401 || response.status === 403) lock()
      if (response.status === 429) {
        const hint = response.headers.get('Retry-After') || ''
        const wait = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
        gate.resumeAt = Math.max(gate.resumeAt, Date.now() + Math.max(1000, Number.isFinite(wait) ? wait : 30000))
        throw new PanelError(429, gate.resumeAt - Date.now())
      }
      if (!response.ok || request.signal.aborted) throw new PanelError(response.status)
      const json = await response.json()
      if (request.signal.aborted || active.aborted || document.hidden || !json?.data) throw new PanelError(0)
      return json.data
    } finally {
      clearTimeout(timer)
      active.removeEventListener('abort', abort)
    }
  }
  return send
}
