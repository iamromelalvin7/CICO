import { useEffect, useRef } from 'react'
import refreshSvg from '../assets/refresh/cico-refresh.svg?raw'
import { syncNow, getSyncState } from '../sync/sync'
import { useToast } from './toast-context'

// Pull to refresh, like a native app: at the top of a screen, pull down and the page follows your
// finger (half as far, so it feels like resistance); let go past the line and CICO syncs. The
// screens read from the local database, so they redraw by themselves once new rows land.
// The browser's own pull-to-refresh stays off (overscroll-behavior: none). Only fingers make touch
// events, so a mouse never pulls. Sideways swipes are left alone (they open the menu).
// While the finger is down the page IS the finger: direct transform writes, no React state.

const THRESHOLD = 70 // px of travel (after resistance) that triggers a refresh
const MAX = 110
const HOLD = 56 // where the page rests while syncing
const RESIST = 0.5
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function PullToRefresh() {
  const ptrRef = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const toastRef = useRef(toast)
  useEffect(() => {
    toastRef.current = toast
  }, [toast])

  useEffect(() => {
    const ptr = ptrRef.current
    const main = document.querySelector('main')
    if (!ptr || !main) return
    let start: { x: number; y: number; locked: boolean | null; dist: number } | null = null
    let busy = false

    const scrolledInside = (el: Element | null) => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true
      }
      return false
    }
    const blocked = (target: Element) =>
      busy ||
      window.scrollY > 0 ||
      !!document.querySelector('dialog[open]') ||
      !!target.closest('textarea, [data-no-pull]') ||
      scrolledInside(target)

    // The page's content moves; pinned things (Ask's message box, the bars) stay put.
    const movers = () =>
      [...main.children].filter((el) => !['fixed', 'sticky'].includes(getComputedStyle(el).position)) as HTMLElement[]

    function place(y: number, animate: boolean) {
      const t = animate ? `transform 320ms ${EASE}, opacity 200ms` : 'none'
      for (const el of movers()) {
        el.style.transition = t
        el.style.transform = y ? `translateY(${y}px)` : ''
      }
      const p = Math.min(1, y / THRESHOLD)
      ptr!.style.transition = t
      ptr!.style.opacity = String(y ? Math.max(0.15, p) : 0)
      ptr!.style.transform = `translate(-50%, ${y - 44}px)`
      ptr!.style.setProperty('--p', busy ? '0.7' : p.toFixed(3))
      ptr!.classList.toggle('is-ready', p >= 1 && !busy)
    }

    function stop() {
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    }

    function begin(e: TouchEvent) {
      if (e.touches.length !== 1 || blocked(e.target as Element)) return
      ptr!.style.top = `${main!.getBoundingClientRect().top}px`
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, locked: null, dist: 0 }
      document.addEventListener('touchmove', move, { passive: false })
      document.addEventListener('touchend', end)
      document.addEventListener('touchcancel', end)
    }

    function move(e: TouchEvent) {
      if (!start) return
      const dx = e.touches[0].clientX - start.x
      const dy = e.touches[0].clientY - start.y
      if (start.locked === null) {
        if (Math.hypot(dx, dy) < 8) return
        if (!(dy > 0 && dy > Math.abs(dx) * 1.2) || window.scrollY > 0) {
          start = null
          stop()
          return
        }
        start.locked = true
      }
      e.preventDefault()
      start.dist = Math.min(MAX, Math.max(0, dy * RESIST))
      place(start.dist, false)
    }

    async function end() {
      stop()
      const s = start
      start = null
      if (!s?.locked) return
      if (s.dist < THRESHOLD) {
        place(0, true)
        return
      }
      busy = true
      ptr!.classList.add('is-spinning')
      place(HOLD, true)
      try {
        await syncNow()
      } finally {
        busy = false
        ptr!.classList.remove('is-spinning')
        place(0, true)
      }
      const phase = getSyncState().phase
      if (phase === 'offline') toastRef.current('You’re offline', 'Changes stay here and sync when you’re back.')
      else if (phase === 'error') toastRef.current('Couldn’t sync', 'CICO will try again shortly.')
    }

    document.addEventListener('touchstart', begin, { passive: true })
    return () => {
      document.removeEventListener('touchstart', begin)
      stop()
    }
  }, [])

  return <div ref={ptrRef} className="cico-ptr" aria-hidden dangerouslySetInnerHTML={{ __html: refreshSvg }} />
}
