import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { AssistantWidget } from '@/features/assistant/AssistantWidget'
import { useLiveUpdates } from '@/features/live/useLiveUpdates'
import { DemoBanner } from '@/features/demo/demo'
import { NotificationBell } from '@/features/notifications/NotificationBell'
import { useUnreadCount } from '@/features/notifications/api'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { navFor, platformNav, utilityNav, type NavItem } from './nav'
import { portalLabel, portalOf } from './auth/types'
import { CommandPalette, Kbd } from './CommandPalette'
import { ThemeMenu } from './theme/ThemeMenu'
import { ServiceStatus } from '@/components/common/ServiceStatus'
import { OrgSwitcher, UserMenu } from './OrgSwitcher'
import { cn } from '@/lib/utils'
import { usePendingCount } from '@/features/workspace/work'
import { useAuth } from './auth/AuthProvider'
import { atLeast } from './auth/types'

function readCollapsed() { try { return localStorage.getItem('wt-sidebar') === 'collapsed' } catch { return false } }
function saveCollapsed(v: boolean) { try { localStorage.setItem('wt-sidebar', v ? 'collapsed' : 'expanded') } catch { /* ignore */ } }

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" className="size-7 shrink-0" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#13213F" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="none" stroke="rgb(255 255 255 / 0.12)" />
      <path d="M9 10.5v11M9 16h7.5a3 3 0 0 1 3 3v2.5" stroke="#8FB0FF" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <circle cx="19.5" cy="10.5" r="2.6" fill="#fff" />
    </svg>
  )
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2.5', compact ? 'justify-center' : 'px-2')}>
      <BrandMark />
      {!compact && <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink">WorkTrace</span>}
    </div>
  )
}

function SideLink({ item, compact }: { item: NavItem; compact: boolean }) {
  const Icon = item.icon
  const { activeOrg } = useAuth()
  const pending = usePendingCount(item.to === '/review' && atLeast(activeOrg?.role, 'TEAM_LEAD'))
  const unread = useUnreadCount()
  const badge = item.to === '/review' ? pending.data?.pending ?? 0 : item.to === '/notifications' ? unread.data?.count ?? 0 : 0
  const link = (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      aria-label={compact ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'relative flex h-8 items-center gap-2.5 rounded-md text-[13.5px] transition-colors',
          compact ? 'justify-center px-0' : 'px-2',
          isActive
            ? 'bg-signal-wash font-medium text-ink before:absolute before:-left-3 before:top-1.5 before:h-5 before:w-[3px] before:rounded-r before:bg-signal'
            : 'text-slate hover:bg-paper hover:text-ink',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={cn('size-4 shrink-0', isActive ? 'text-signal' : 'text-mist')} aria-hidden />
          {!compact && item.label}
          {badge > 0 && (compact
            ? <span className="absolute right-1 top-1 size-2 rounded-full bg-signal" aria-label={item.to === '/review' ? `${badge} to review` : `${badge} unread`} />
            : <span className="ml-auto rounded-full bg-signal px-1.5 text-[11px] font-semibold leading-[18px] text-on-ink" aria-label={item.to === '/review' ? `${badge} to review` : `${badge} unread`}>{badge}</span>)}
        </>
      )}
    </NavLink>
  )
  if (!compact) return link
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{link}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="right" sideOffset={10} className="z-50 rounded-md bg-ink px-2 py-1 text-xs font-medium text-on-ink">
          {item.label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function SidebarNav({ compact = false }: { compact?: boolean }) {
  const { activeOrg, me } = useAuth()
  const portal = portalOf(activeOrg?.role)
  return (
    <>
      {!compact && <p className="mt-4 px-2 text-xs text-mist" data-testid="portal-label">{portalLabel[portal]} portal</p>}
      <nav className={cn('flex-1 space-y-6 overflow-y-auto overflow-x-hidden', compact ? 'mt-6' : 'mt-3')} aria-label="Main">
        {navFor(activeOrg?.role).map((g) => (
          <div key={g.label}>
            {compact ? <div className="mx-2 mb-2 h-px bg-rule" /> : <p className="mb-1.5 px-2 text-xs font-medium text-mist">{g.label}</p>}
            <div className="space-y-0.5">{g.items.map((i) => <SideLink key={i.to} item={i} compact={compact} />)}</div>
          </div>
        ))}
      </nav>
      <div className="space-y-0.5 border-t border-rule pt-3">
        {utilityNav.map((i) => <SideLink key={i.to} item={i} compact={compact} />)}
        {me?.isSuperAdmin && <SideLink item={platformNav} compact={compact} />}
      </div>
      {!compact && (
        <div className="mt-3 rounded-md border border-rule bg-paper px-3 py-2.5">
          <ServiceStatus />
        </div>
      )}
    </>
  )
}

export function AppShell() {
  useLiveUpdates()
  const { activeOrg } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const location = useLocation()
  useEffect(() => setMenuOpen(false), [location.pathname])

  const toggleCollapsed = () => setCollapsed((c) => { saveCollapsed(!c); return !c })

  return (
    <Tooltip.Provider delayDuration={200}>
      <div className="flex min-h-svh">
        <div className={cn('hidden shrink-0 border-r border-rule bg-surface transition-[width] duration-200 md:block', collapsed ? 'w-[64px]' : 'w-[248px]')}>
          <aside className={cn('sticky top-0 flex h-svh flex-col py-4', collapsed ? 'px-2' : 'px-3')}>
            <div className={cn('flex items-center', collapsed ? 'flex-col gap-3' : 'justify-between')}>
              <Brand compact={collapsed} />
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="grid size-7 place-items-center rounded-md text-mist hover:bg-paper hover:text-ink"
              >
                {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
              </button>
            </div>
            <SidebarNav compact={collapsed} />
          </aside>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-rule bg-surface/85 px-4 backdrop-blur md:px-8">
            <button
              type="button"
              className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper md:hidden"
              aria-label="Open navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <Menu className="size-5" />
            </button>
            <div className="md:hidden"><Brand /></div>
            <div className="hidden sm:block"><OrgSwitcher /></div>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="hidden h-8 w-72 items-center gap-2 rounded-md border border-rule bg-paper px-2.5 text-[13px] text-mist transition-colors hover:border-rule-strong hover:text-slate lg:flex"
              >
                <Search className="size-4" aria-hidden />
                Jump to…
                <span className="ml-auto flex gap-1"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
              </button>
              <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Open command menu" className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper lg:hidden">
                <Search className="size-4" />
              </button>
              <NotificationBell />
              <ThemeMenu />
              <UserMenu />
            </div>
          </header>

          {menuOpen && (
            <div className="fixed inset-0 z-30 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
              <div className="absolute inset-0 bg-overlay" onClick={() => setMenuOpen(false)} />
              <aside className="absolute inset-y-0 left-0 flex w-[272px] flex-col bg-surface px-3 py-4 shadow-xl">
                <div className="flex items-center justify-between">
                  <Brand />
                  <button type="button" aria-label="Close navigation" className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper" onClick={() => setMenuOpen(false)}>
                    <X className="size-5" />
                  </button>
                </div>
                <SidebarNav />
              </aside>
            </div>
          )}

          <DemoBanner />
          <main className="mx-auto w-full max-w-[1180px] flex-1 px-4 pb-24 pt-8 md:px-8">
            {activeOrg?.suspended && location.pathname !== '/platform' && (
              <div role="alert" className="mb-6 rounded-lg border border-danger/30 bg-danger-wash px-4 py-3 text-[14px] text-danger">
                <strong className="font-semibold">{activeOrg.name} is suspended.</strong> Its data is kept, but nobody can use it until it's restored. Contact the people who run your WorkTrace.
              </div>
            )}
            <Outlet />
          </main>
        </div>
      </div>
      <AssistantWidget />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onToggleSidebar={toggleCollapsed} />
    </Tooltip.Provider>
  )
}
