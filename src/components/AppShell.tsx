import {
  House,
  Menu,
  MessagesSquare,
  Plus,
  ReceiptText,
  Search,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { goTo, routeHref, type Route } from '../hooks/useHashRoute'
import { useDisplayName } from '../lib/profile'
import { SyncStatus } from './SyncStatus'
import { PullToRefresh } from './PullToRefresh'

interface NavItem {
  route: Route
  label: string
  mobileLabel: string
  icon: LucideIcon
}

const MAIN_NAV: NavItem[] = [
  { route: 'overview', label: 'Overview', mobileLabel: 'Home', icon: House },
  { route: 'add', label: 'Add transaction', mobileLabel: 'Add', icon: Plus },
  { route: 'transactions', label: 'Transactions', mobileLabel: 'Activity', icon: ReceiptText },
  { route: 'ask', label: 'Ask CICO', mobileLabel: 'Ask AI', icon: MessagesSquare },
]
// The phone's bottom bar: Ask AI in the middle. Add is not a tab there; it floats above the bar.
const BOTTOM_NAV: Route[] = ['overview', 'ask', 'transactions']
const SETTINGS: NavItem = { route: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: Settings }

const COLLAPSED_KEY = 'cico:sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)

  function toggleCollapsed() {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1')
      } catch {
        // Not remembered in private browsing; the toggle still works.
      }
      return !c
    })
  }

  return (
    <div className="min-h-dvh lg:flex">
      <SidebarNav route={route} collapsed={collapsed} onToggle={toggleCollapsed} />
      {/* Room for the tab bar, plus the floating add button on pages that show it. Ask has no
          add button, so its message box sits right on the tab bar. */}
      <div
        className={`min-w-0 flex-1 lg:pb-0 ${
          route === 'ask'
            ? 'pb-[calc(4rem+1px+env(safe-area-inset-bottom))]'
            : 'pb-[calc(8.5rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <MobileTopBar onMenu={() => setDrawerOpen(true)} />
        <DesktopTopBar />
        <main>{children}</main>
      </div>
      <MobileBottomNav route={route} />
      <MobileAddButton route={route} />
      <PullToRefresh />
      <MobileDrawer
        route={route}
        open={drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  )
}

function Wordmark() {
  return <span className="font-serif text-2xl font-semibold tracking-tight text-deep">CICO</span>
}

function SidebarNav({ route, collapsed, onToggle }: { route: Route; collapsed: boolean; onToggle: () => void }) {
  return (
    <aside
      className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface py-5 transition-[width] duration-200 ease-out lg:flex ${
        collapsed ? 'w-[76px] px-3' : 'w-60 px-4'
      }`}
    >
      <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between pl-3'}`}>
        {!collapsed && <Wordmark />}
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex size-11 cursor-pointer items-center justify-center rounded-sm text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink"
        >
          <Menu aria-hidden className="size-5" />
        </button>
      </div>
      <nav aria-label="Main" className="mt-7">
        <NavList items={MAIN_NAV} route={route} collapsed={collapsed} />
      </nav>
      <div className="mt-auto flex flex-col gap-4">
        <NavList items={[SETTINGS]} route={route} collapsed={collapsed} />
        {collapsed ? <SyncStatus compact className="justify-center" /> : <SyncStatus className="px-3" />}
      </div>
    </aside>
  )
}

function NavList({
  items,
  route,
  collapsed = false,
  mobileLabels = false,
  onNavigate,
}: {
  items: NavItem[]
  route: Route
  collapsed?: boolean
  // The phone drawer uses the bottom bar's names, so each screen has one name per device.
  mobileLabels?: boolean
  onNavigate?: () => void
}) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map(({ route: r, label: fullLabel, mobileLabel, icon: Icon }) => {
        const label = mobileLabels ? mobileLabel : fullLabel
        const active = r === route
        return (
          <li key={r}>
            <a
              href={routeHref(r)}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              title={collapsed ? label : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-sm text-sm font-medium transition-colors duration-150 ${
                collapsed ? 'justify-center' : 'px-3'
              } ${active ? 'bg-primary-soft text-primary' : 'text-ink-muted hover:bg-surface-muted hover:text-ink'}`}
            >
              <Icon aria-hidden className="size-[18px] shrink-0" />
              <span className={collapsed ? 'sr-only' : ''}>{label}</span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

function DesktopTopBar() {
  const name = useDisplayName()
  const [query, setQuery] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    const q = query.trim()
    goTo(routeHref('transactions', q ? { q } : undefined))
    setQuery('')
  }

  return (
    <div className="hidden items-center justify-between gap-4 border-b border-border bg-surface/70 px-8 py-3 backdrop-blur lg:flex">
      <form role="search" onSubmit={submit} className="relative w-full max-w-md">
        <label htmlFor="global-search" className="sr-only">
          Search transactions
        </label>
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
        <input
          id="global-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search transactions…"
          autoComplete="off"
          className="block h-10 w-full rounded-sm border border-border bg-bg pr-3 pl-9 text-base text-ink lg:text-sm placeholder:text-ink-muted/80 transition-colors duration-150 hover:border-ink-muted/40 focus:border-primary focus:bg-surface focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
        />
      </form>
      <div className="flex items-center gap-2">
        <a
          href={routeHref('add')}
          className="inline-flex h-10 items-center gap-2 rounded-sm bg-primary px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-primary-hover"
        >
          <Plus aria-hidden className="size-4" />
          Add transaction
        </a>
        <a
          href={routeHref('settings')}
          aria-label="Settings"
          title="Settings"
          className="flex size-10 items-center justify-center rounded-full bg-deep text-sm font-semibold text-mint transition-opacity duration-150 hover:opacity-90"
        >
          {name ? name.charAt(0).toUpperCase() : <Settings aria-hidden className="size-[18px]" />}
        </a>
      </div>
    </div>
  )
}

function MobileTopBar({ onMenu }: { onMenu: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:hidden">
      <div className="flex items-center">
        <button
          type="button"
          onClick={onMenu}
          aria-label="Open menu"
          className="flex size-11 cursor-pointer items-center justify-center rounded-sm text-ink transition-colors duration-150 hover:bg-surface-muted"
        >
          <Menu aria-hidden className="size-5" />
        </button>
        <Wordmark />
      </div>
      <SyncStatus className="pr-2" />
    </div>
  )
}

// The phone menu. Like the Claude app: swipe right from anywhere to pull it out, swipe left to
// put it away, or tap the menu button. While a finger is down the panel IS the finger (direct
// transform writes, no transition); on release it finishes with the iOS sheet curve, opening on
// distance past half or on a flick. It stays a modal <dialog>: focus is trapped, Escape and a
// tap outside close it, and focus returns to the menu button.
const SHEET_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const FLICK = 0.3 // px per ms

function scrollsSideways(el: Element | null): boolean {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const { overflowX } = getComputedStyle(node)
    if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth) return true
  }
  return false
}

function MobileDrawer({
  route,
  open,
  onOpen,
  onClose,
}: {
  route: Route
  open: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  const closeTimer = useRef<number | undefined>(undefined)
  const dragged = useRef(false)
  openRef.current = open

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const duration = () => (reduced() ? 0 : 500)
  const width = () => panelRef.current?.offsetWidth ?? 320

  // x: 0 is fully open, -width is closed. The scrim is always exactly as dark as the panel is out.
  function place(x: number, animate: boolean) {
    const panel = panelRef.current
    const scrim = scrimRef.current
    if (!panel || !scrim) return
    const t = animate && duration() ? `${duration()}ms ${SHEET_EASE}` : ''
    panel.style.transition = t ? `transform ${t}` : 'none'
    scrim.style.transition = t ? `opacity ${t}` : 'none'
    panel.style.transform = `translate3d(${x}px, 0, 0)`
    scrim.style.opacity = String(Math.max(0, Math.min(1, 1 + x / width())))
  }

  // Where the panel is right now, even mid-animation, so a finger can catch it.
  function currentX(): number {
    const panel = panelRef.current
    if (!panel) return -width()
    const transform = getComputedStyle(panel).transform
    return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : 0
  }

  function slideShut() {
    window.clearTimeout(closeTimer.current)
    place(-width(), true)
    closeTimer.current = window.setTimeout(() => ref.current?.close(), duration())
  }

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open) {
      window.clearTimeout(closeTimer.current)
      if (!dialog.open) {
        dialog.showModal() // shown first: a closed dialog has no width to measure
        place(-width(), false)
        // Focus the drawer itself rather than its first button, so no focus ring flashes on
        // the close button when the menu is opened by touch.
        dialog.focus()
        panelRef.current?.getBoundingClientRect() // commit the start position before sliding
      }
      place(0, true)
      // The page behind stays put while the drawer is open.
      const root = document.documentElement
      const previous = root.style.overflow
      root.style.overflow = 'hidden'
      return () => {
        root.style.overflow = previous
      }
    }
    if (dialog.open) slideShut()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // The swipe, on the whole page (to open) and on the menu (to close).
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    let start: { x: number; y: number; from: number; opening: boolean; locked: boolean | null } | null = null
    let samples: { x: number; t: number }[] = []

    function stop() {
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    }

    function begin(e: TouchEvent) {
      const dialog = ref.current
      if (!dialog || wide.matches || e.touches.length !== 1) return
      const target = e.target as Element
      const opening = !openRef.current
      if (opening && (target.closest('input, textarea, select, [contenteditable="true"], [data-no-swipe]') || scrollsSideways(target))) return
      const touch = e.touches[0]
      start = { x: touch.clientX, y: touch.clientY, from: dialog.open ? currentX() : 0, opening, locked: null }
      samples = [{ x: touch.clientX, t: e.timeStamp }]
      document.addEventListener('touchmove', move, { passive: false })
      document.addEventListener('touchend', end)
      document.addEventListener('touchcancel', end)
    }

    function move(e: TouchEvent) {
      if (!start) return
      const touch = e.touches[0]
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (start.locked === null) {
        if (Math.hypot(dx, dy) < 10) return
        const sideways = Math.abs(dx) > Math.abs(dy) * 1.2 && (start.opening ? dx > 0 : dx < 0)
        if (!sideways) {
          start = null
          stop()
          return
        }
        start.locked = true
        dragged.current = true
        window.clearTimeout(closeTimer.current)
        const dialog = ref.current
        if (dialog && !dialog.open) {
          dialog.showModal()
          dialog.focus()
          start.from = -width() // measurable only once it's shown
          place(start.from, false)
        }
      }
      e.preventDefault() // the page doesn't scroll while the menu is being dragged
      place(Math.min(0, Math.max(-width(), start.from + dx)), false)
      samples.push({ x: touch.clientX, t: e.timeStamp })
      while (samples.length > 2 && e.timeStamp - samples[0].t > 100) samples.shift()
    }

    function end(e: TouchEvent) {
      stop()
      const s = start
      start = null
      if (!s?.locked) return
      const first = samples[0]
      const last = samples[samples.length - 1]
      // A finger that stopped before lifting has no fling left in it.
      const still = e.timeStamp - last.t > 80
      const velocity = !still && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0
      const progress = 1 + currentX() / width()
      const keepOpen = velocity > FLICK ? true : velocity < -FLICK ? false : progress > 0.5
      if (keepOpen) {
        place(0, true)
        if (!openRef.current) onOpen()
      } else if (openRef.current) onClose()
      else slideShut()
      window.setTimeout(() => {
        dragged.current = false
      }, 0)
    }

    document.addEventListener('touchstart', begin, { passive: true })
    return () => {
      document.removeEventListener('touchstart', begin)
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      tabIndex={-1}
      onClose={onClose}
      onCancel={(e) => {
        // Escape slides it shut instead of snapping it away.
        e.preventDefault()
        onClose()
      }}
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-ink outline-none backdrop:bg-transparent lg:hidden"
    >
      <div
        ref={scrimRef}
        aria-hidden
        className="absolute inset-0 bg-black/35"
        onClick={() => {
          if (!dragged.current) onClose()
        }}
      />
      <div
        ref={panelRef}
        className="relative flex h-full w-[min(320px,85vw)] flex-col overflow-y-auto overscroll-contain bg-surface px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg will-change-transform"
      >
        <div className="flex items-center justify-between pl-3">
          <Wordmark />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex size-11 cursor-pointer items-center justify-center rounded-sm text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <nav aria-label="Menu" className="mt-6">
          {/* Only what the bottom bar doesn't have (Add stays: its button hides on Ask). */}
          <NavList items={[...MAIN_NAV.filter((n) => !BOTTOM_NAV.includes(n.route)), SETTINGS]} route={route} onNavigate={onClose} />
        </nav>
        <SyncStatus className="mt-auto px-3 pt-6" />
      </div>
    </dialog>
  )
}

function MobileBottomNav({ route }: { route: Route }) {
  const items = BOTTOM_NAV.map((r) => MAIN_NAV.find((n) => n.route === r)!)
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      <ul className="mx-auto flex max-w-md items-stretch justify-around">
        {items.map(({ route: r, mobileLabel, icon: Icon }) => {
          const active = r === route
          return (
            <li key={r} className="flex-1">
              <a
                href={routeHref(r)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors duration-150 ${
                  active ? 'text-primary' : 'text-ink-muted'
                }`}
              >
                <span className="flex h-10 items-center justify-center">
                  <span
                    className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150 ${active ? 'bg-primary-soft' : ''}`}
                  >
                    <Icon aria-hidden className="size-5" />
                  </span>
                </span>
                {mobileLabel}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// Add floats in the centre above the bottom bar, over Ask AI. Hidden on Add itself, and on Ask,
// whose message box sits where the button would be.
function MobileAddButton({ route }: { route: Route }) {
  if (route === 'add' || route === 'ask') return null
  return (
    <a
      href={routeHref('add')}
      aria-label="Add transaction"
      title="Add transaction"
      className="fixed left-1/2 -ml-7 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full bg-primary text-white shadow-lg transition-[transform,background-color] duration-150 ease-out hover:bg-primary-hover active:scale-95 motion-reduce:transition-none lg:hidden"
    >
      <Plus aria-hidden className="size-6" strokeWidth={2.25} />
    </a>
  )
}
