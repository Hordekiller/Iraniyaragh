import { useEffect, useRef, useState } from 'react'
import { createPrivateSupportImageViewer, privateImageStatus, type PrivateSupportImagePhase, type PrivateSupportImageWire } from '../../../../../packages/contracts/src/support-image-read'

export function PrivateSupportImage({ load }: { load: () => Promise<PrivateSupportImageWire> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof createPrivateSupportImageViewer>>(null)
  const [phase, setPhase] = useState<PrivateSupportImagePhase>('idle')
  useEffect(() => {
    const handle = createPrivateSupportImageViewer(() => canvas.current, setPhase)
    viewer.current = handle
    return handle.dispose
  }, [])
  const shown = phase === 'shown'
  return <div>
    {!shown && <button type="button" disabled={phase === 'loading'} onClick={() => { void viewer.current?.open(load) }}>مشاهده تصویر خصوصی</button>}
    <canvas role="img" aria-label="تصویر خصوصی گفتگو" ref={canvas} hidden={!shown} style={{ display: shown ? 'block' : 'none', maxWidth: '100%', height: 'auto' }} />
    {privateImageStatus[phase] && <span role="status">{privateImageStatus[phase]}</span>}
  </div>
}
