import { useEffect, useState } from 'react'

export function useSupportChatAvailability(shopMode: boolean, preview: boolean) {
  const [available, setAvailable] = useState(false)
  const checkLive = !shopMode && !preview
  useEffect(() => {
    if (!checkLive) return
    let mounted = true
    let request: AbortController | undefined
    const refresh = async () => {
      request?.abort()
      const current = new AbortController()
      request = current
      const timer = window.setTimeout(() => current.abort(), 4000)
      let enabled = false
      try {
        const response = await fetch('/api/v1/support-chat/availability', {
          credentials: 'omit', cache: 'no-store', redirect: 'error', signal: current.signal,
        })
        if (response.ok) {
          const result: unknown = await response.json()
          const data = result !== null && typeof result === 'object' && 'data' in result ? result.data : null
          enabled = data !== null && typeof data === 'object' && 'enabled' in data && data.enabled === true
        }
      } catch {
        // An unavailable status must not replace the ordinary contact links.
      } finally {
        window.clearTimeout(timer)
        if (mounted && request === current) setAvailable(enabled && !current.signal.aborted)
      }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    void refresh()
    const interval = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      mounted = false
      request?.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [checkLive])
  return checkLive && available
}
