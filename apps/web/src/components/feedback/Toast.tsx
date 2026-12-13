import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { ReactNode } from 'react'
import { ToastContext } from './toast-context'

const TOAST_DURATION_MS = 5000

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string } | null>(null)
  const [paused, setPaused] = useState(false)
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = useCallback((message: string) => {
    setToast({ message })
    setPaused(false)
  }, [])

  useEffect(() => {
    if (toast === null) return
    if (paused) return
    dismissTimer.current = setTimeout(() => {
      dismissTimer.current = null
      setToast(null)
    }, TOAST_DURATION_MS)
    return () => {
      if (dismissTimer.current !== null) {
        clearTimeout(dismissTimer.current)
        dismissTimer.current = null
      }
    }
  }, [toast, paused])

  const value = useMemo(() => ({ show }), [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
            className="fixed bottom-40 lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] flex w-max max-w-[calc(100%_-_2rem)] items-center gap-2 rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-start text-sm font-bold leading-relaxed text-white shadow-2xl"
            role="status"
            aria-live="polite"
          >
            <span className="flex items-center gap-2 min-w-0">✓ {toast.message}</span>
            <button
              type="button"
              onClick={() => {
                if (dismissTimer.current !== null) clearTimeout(dismissTimer.current)
                setToast(null)
              }}
              aria-label="بستن اعلان"
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-white transition"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </ToastContext.Provider>
  )
}