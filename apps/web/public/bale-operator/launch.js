// The provider bridge is confined to this launch document; it never receives an operator token.
(() => {
  const status = document.getElementById('status')
  try {
    const app = window.Bale?.WebApp
    app?.ready?.()
    const value = app?.initData
    if (typeof value !== 'string' || !value || new TextEncoder().encode(value).length > 8192) {
      status.textContent = 'از دکمهٔ «پنل اپراتور» در گفت‌وگوی خصوصی بازوی ایرانی یراق وارد شوید.'
      return
    }
    const form = document.createElement('form')
    form.method = 'post'
    form.action = '/bale/operator/panel'
    form.autocomplete = 'off'
    const field = document.createElement('input')
    field.type = 'hidden'
    field.name = 'initData'
    field.value = value
    form.append(field)
    document.body.append(form)
    form.submit()
    form.remove()
    status.textContent = 'اگر پنل باز نشد، آن را ببندید و از داخل بله دوباره وارد شوید.'
  } catch {
    status.textContent = 'ارتباط با بله برقرار نشد. پنل را ببندید و دوباره باز کنید.'
  }
})()
