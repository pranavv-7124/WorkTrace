import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronsUpDown, FlaskConical, Loader2, LogOut, Plus, Settings, UserRound } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useAuth } from './auth/AuthProvider'
import { roleLabel } from './auth/types'
import { Badge } from '@/components/ui/badge'
import { useCreateDemo } from '@/features/demo/demo'

const menuCls = 'z-50 min-w-60 rounded-lg border border-rule bg-surface p-1.5 text-[13px] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.35)] data-[state=open]:animate-[wt-pop_120ms_ease-out]'
const itemCls = 'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-ink outline-none data-[highlighted]:bg-paper [&_svg]:size-4 [&_svg]:text-mist'

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('')
}

export function OrgSwitcher() {
  const { me, activeOrg, setActiveOrg } = useAuth()
  const navigate = useNavigate()
  const demo = useCreateDemo()
  if (!me || !activeOrg) return null
  const hasDemo = me.memberships.some((m) => m.isDemo)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="flex h-8 max-w-[260px] items-center gap-2 rounded-md border border-rule px-2 text-[13px] text-ink transition-colors hover:bg-paper data-[state=open]:bg-paper">
        <span className="grid size-5 shrink-0 place-items-center rounded bg-signal text-[10px] font-semibold text-on-ink">{initials(activeOrg.name)}</span>
        <span className="truncate font-medium">{activeOrg.name}</span>
        {activeOrg.isDemo && <Badge tone="warn">Demo</Badge>}
        <ChevronsUpDown className="size-3.5 shrink-0 text-mist" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={6} className={menuCls}>
          <DropdownMenu.Label className="px-2 pb-1 pt-1.5 text-xs text-mist">Organizations</DropdownMenu.Label>
          {me.memberships.filter((m) => m.status !== 'DEACTIVATED').map((m) => (
            <DropdownMenu.Item key={m.organizationId} className={itemCls} onSelect={() => { setActiveOrg(m.organizationId); navigate('/') }}>
              <span className="grid size-5 place-items-center rounded bg-paper text-[10px] font-semibold text-slate ring-1 ring-rule">{initials(m.name)}</span>
              <span className="flex-1 truncate">{m.name}</span>
              {m.isDemo && <Badge tone="warn">Demo</Badge>}
              <span className="text-xs text-mist">{roleLabel[m.role]}</span>
              {m.organizationId === activeOrg.organizationId && <Check className="!text-signal" />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1.5 h-px bg-rule" />
          {/* New company workspaces and the demo are founder/admin actions. */}
          {activeOrg.role === 'ORG_ADMIN' && <DropdownMenu.Item className={itemCls} onSelect={() => navigate('/onboarding/new')}><Plus /> Create another company workspace</DropdownMenu.Item>}
          {!hasDemo && activeOrg.role === 'ORG_ADMIN' && (
            <DropdownMenu.Item className={itemCls} disabled={demo.busy} onSelect={(e) => { e.preventDefault(); void demo.start() }}>
              {demo.busy ? <Loader2 className="animate-spin" /> : <FlaskConical />} {demo.busy ? 'Building the demo…' : 'Explore a demo workspace'}
            </DropdownMenu.Item>
          )}
          {demo.error && <p className="px-2 py-1 text-xs text-danger">{demo.error}</p>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function UserMenu() {
  const { me, activeOrg, logout } = useAuth()
  const navigate = useNavigate()
  if (!me) return null
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger aria-label="Account menu" className="ml-1 grid size-8 place-items-center rounded-full bg-ink text-xs font-semibold text-on-ink ring-offset-2 ring-offset-surface transition-shadow hover:ring-2 hover:ring-rule-strong">
        {initials(me.displayName)}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className={menuCls}>
          <div className="px-2 pb-2 pt-1.5">
            <p className="font-medium text-ink">{me.displayName}</p>
            <p className="text-xs text-mist">{me.email}</p>
            {activeOrg && <p className="mt-1 text-xs text-slate">{roleLabel[activeOrg.role]} in {activeOrg.name}</p>}
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-rule" />
          <DropdownMenu.Item className={itemCls} onSelect={() => navigate('/settings')}><Settings /> Settings</DropdownMenu.Item>
          <DropdownMenu.Item className={itemCls} onSelect={() => navigate('/settings?tab=profile')}><UserRound /> Your profile</DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-rule" />
          <DropdownMenu.Item className={itemCls} onSelect={async () => { await logout(); navigate('/welcome') }}><LogOut /> Sign out</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
