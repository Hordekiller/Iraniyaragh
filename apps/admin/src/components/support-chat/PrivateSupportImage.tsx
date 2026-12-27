'use client';

import { useEffect, useRef, useState } from 'react'

type ImageResponse = { mime: string; imageBase64: string }
export function PrivateSupportImage({ load }: { load: () => Promise<ImageResponse> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const active = useRef(false)
  const pending = useRef(false)
  const viewEpoch = useRef(0)
  const [status, setStatus] = useState('')
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    active.current = true
    const clear = () => {
      viewEpoch.current += 1
      pending.current = false
      const node = canvas.current
      if (node) { node.width = 0; node.height = 0 }
      setVisible(false)
      setStatus('')
    }
    window.addEventListener('pagehide', clear)
    return () => { active.current = false; viewEpoch.current += 1; window.removeEventListener('pagehide', clear) }
  }, [])
  async function view() {
    if (pending.current || visible) return
    pending.current = true
    const episode = viewEpoch.current
    const stillCurrent = () => active.current && viewEpoch.current === episode
    setStatus('در حال دریافت تصویر…')
    try {
      const data = await load()
      if (!stillCurrent()) return
      if (data.mime !== 'image/jpeg' || data.imageBase64.length > 349528 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.imageBase64)) throw Error()
      const bytes = Uint8Array.from(atob(data.imageBase64), char => char.charCodeAt(0))
      if (!bytes.length || bytes.length > 256 * 1024) throw Error()
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
      try {
        const node = canvas.current
        if (!stillCurrent() || !node) return
        if (image.width > 1024 || image.height > 1024) throw Error()
        node.width = image.width
        node.height = image.height
        const context = node.getContext('2d')
        if (!context) throw Error()
        context.drawImage(image, 0, 0)
        setVisible(true)
        setStatus('')
      } finally { image.close() }
    } catch { if (stillCurrent()) setStatus('تصویر دریافت نشد. دوباره تلاش کنید.') }
    finally { if (stillCurrent()) pending.current = false }
  }
  return <div>
    {!visible && <button type="button" onClick={() => { void view() }}>مشاهده تصویر خصوصی</button>}
    <canvas role="img" aria-label="تصویر خصوصی گفتگو" ref={canvas} hidden={!visible} style={{ display: visible ? 'block' : 'none', maxWidth: '100%', height: 'auto' }} />
    {status && <span role="status">{status}</span>}
  </div>
}
