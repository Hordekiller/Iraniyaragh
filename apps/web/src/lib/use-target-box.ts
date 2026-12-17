import { useEffect, useRef, useState, type RefObject } from 'react'

export interface TargetBox { top: number; left: number; width: number; height: number }
interface Measured { selector: string; resetKey: unknown; box: TargetBox | null; element: HTMLElement | null }

const PAD = 6
const REVEAL_MARGIN = 80

export function firstVisible(selector: string, ownOverlay?: HTMLElement | null): HTMLElement | null {
  let nodes: NodeListOf<HTMLElement>
  try { nodes = document.querySelectorAll<HTMLElement>(selector) } catch { return null }
  for (const node of nodes) {
    if (node.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"], [hidden], [inert]')) continue
    const style = window.getComputedStyle(node)
    if (style.visibility !== 'visible' || style.pointerEvents === 'none') continue
    const rect = node.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    if (x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight && typeof document.elementFromPoint === 'function') {
      let foremost = document.elementFromPoint(x, y)
      // The measuring helper may itself be covering the point before it docks
      // on the opposite side. Only look past that helper, not other overlays.
      if (foremost && ownOverlay?.contains(foremost) && typeof document.elementsFromPoint === 'function') {
        foremost = document.elementsFromPoint(x, y).find(hit => !ownOverlay.contains(hit)) ?? null
      }
      if (foremost && foremost !== node && !node.contains(foremost)) continue
    }
    if (rect.width > 0 && rect.height > 0 && node.getClientRects().length > 0) return node
  }
  return null
}

function sameBox(a: TargetBox | null, b: TargetBox | null) {
  return a === b || (a !== null && b !== null && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height)
}

/**
 * Follows the first visible element matching `selector` (dialogs open, pages load,
 * layout shifts) and scrolls it into view once when it first appears. Measurements
 * are tagged with their selector so a stale box is never shown for a new step.
 */
export function useTargetBox(selector: string | undefined, resetKey?: unknown, ownOverlay?: RefObject<HTMLElement | null>) {
  const [measured, setMeasured] = useState<Measured | null>(null)
  const scrollAttempt = useRef<{ selector: string | undefined; resetKey: unknown; completed: boolean } | null>(null)
  const current = measured && measured.selector === selector && Object.is(measured.resetKey, resetKey) ? measured : null

  useEffect(() => {
    if (!scrollAttempt.current || scrollAttempt.current.selector !== selector || !Object.is(scrollAttempt.current.resetKey, resetKey)) {
      scrollAttempt.current = { selector, resetKey, completed: false }
    }
    const attempt = scrollAttempt.current
    if (!selector) return
    let frame = 0
    const measure = () => {
      frame = 0
      const found = firstVisible(selector, ownOverlay?.current)
      const rect = found?.getBoundingClientRect()
      const next = rect ? { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 } : null
      setMeasured(previous => previous && previous.selector === selector && Object.is(previous.resetKey, resetKey)
        && previous.element === found && sameBox(previous.box, next) ? previous : { selector, resetKey, box: next, element: found })
      if (found && rect && !attempt.completed) {
        // Once this step first finds a target, hiding/revealing it must not
        // steal the customer's scroll position or restart a running scroll.
        attempt.completed = true
        const viewportHeight = window.innerHeight
        const intersectsViewport = rect.bottom > 0 && rect.top < viewportHeight
        const fitsRevealZone = rect.height <= viewportHeight - 2 * REVEAL_MARGIN
        const needsReveal = rect.top < REVEAL_MARGIN || rect.bottom > viewportHeight - REVEAL_MARGIN
        // A visible section larger than the reveal zone cannot be made to fit.
        // Leave its scroll position alone so the shopper keeps what they were reading.
        if (needsReveal && (!intersectsViewport || fitsRevealZone)) {
          const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          found.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
        }
      }
    }
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure) }
    measure()
    const timer = window.setInterval(schedule, 250)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    return () => {
      window.clearInterval(timer)
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  }, [selector, resetKey, ownOverlay])

  return { box: current?.box ?? null, element: current?.element ?? null }
}
