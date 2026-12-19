import { useMemo, useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { cn } from '@/lib/utils'
import { ALL_TYPES, TYPE_META, useEmailSettings, useNotificationActions, useNotifications, usePreferences, useUnreadCount, type EmailMode, type Notification, type NotificationType } from './api'
import { NotificationRow } from './NotificationRow'

function group(items: Notification[]) {
  const today = new Date().setHours(0, 0, 0, 0)
  const out: [string, Notification[]][] = [['Today', []], ['Yesterday', []], ['This week', []], ['Earlier', []]]
  for (const n of items) {
    const d = new Date(n.occurredAt).setHours(0, 0, 0, 0)
    const i = d >= today ? 0 : d >= today - 86_400_000 ? 1 : d >= today - 6 * 86_400_000 ? 2 : 3
    out[i]![1].push(n)
  }
  return out.filter(([, l]) => l.length)
}

export function NotificationsPage() {
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const list = useNotifications(filter)
  const unread = useUnreadCount().data?.count ?? 0
  const { read, readAll } = useNotificationActions()
  const groups = useMemo(() => group(list.data ?? []), [list.data])

  return (
    <div className="space-y-8">
      <PageHeader title="Notifications" description="Assignments, approaching deadlines, blocked prerequisites and meetings waiting for review."
        actions={unread > 0 && <Button variant="secondary" onClick={() => readAll.mutate()}><CheckCheck className="size-4" /> Mark all read</Button>} />
      <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
        <div>
          <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-rule [scrollbar-width:none]">
            {(['all', 'unread'] as const).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm', filter === f ? 'border-signal font-medium text-ink' : 'border-transparent text-slate hover:text-ink')}>
                {f === 'all' ? 'All' : 'Unread'}{f === 'unread' && unread > 0 && <span className="ml-1.5 rounded-full bg-signal px-1.5 text-[11px] font-semibold text-on-ink">{unread}</span>}
              </button>
            ))}
          </div>
          {list.isLoading ? <p className="text-sm text-mist">Loading…</p> : groups.length === 0 ? (
            <EmptyState icon={Bell} title={filter === 'unread' ? 'No unread notifications' : "You're all caught up"}>
              You'll hear here when something is assigned to you, a deadline is close or has passed, work you wait on is blocked, or a meeting needs review.
            </EmptyState>
          ) : (
            <div className="space-y-6">
              {groups.map(([label, items]) => (
                <section key={label}>
                  <h2 className="mb-1 px-3 text-xs font-medium text-mist">{label}</h2>
                  <div className="divide-y divide-rule rounded-lg border border-rule bg-surface p-1">
                    {items.map((n) => <NotificationRow key={n.id} n={n} onOpen={(x) => { if (!x.readAt) read.mutate(x.id) }} />)}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-4">
          <Preferences />
          <EmailPreference />
        </div>
      </div>
    </div>
  )
}

function Preferences() {
  const { activeOrg } = useAuth()
  const { q, save } = usePreferences()
  const muted = new Set(q.data?.muted ?? [])
  const toggle = (t: NotificationType) => {
    const next = new Set(muted); if (next.has(t)) next.delete(t); else next.add(t)
    save.mutate([...next])
  }
  const types = ALL_TYPES.filter((t) => t !== 'REVIEW_WAITING' || atLeast(activeOrg?.role, 'TEAM_LEAD'))
  return (
    <aside className="h-fit rounded-lg border border-rule bg-surface p-5">
      <h2 className="text-sm font-semibold text-ink">What you hear about</h2>
      <p className="mt-1 text-[13px] text-slate">In this organization. Turning one off stops new ones; past notifications stay.</p>
      <ul className="mt-4 space-y-3">
        {types.map((t) => {
          const m = TYPE_META[t]; const on = !muted.has(t)
          return (
            <li key={t} className="flex items-start gap-3">
              <button type="button" role="switch" aria-checked={on} aria-label={m.label} disabled={q.isLoading || save.isPending} onClick={() => toggle(t)}
                className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60', on ? 'bg-signal' : 'bg-rule-strong')}>
                <span className={cn('absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left]', on ? 'left-[18px]' : 'left-0.5')} />
              </button>
              <span>
                <span className="block text-[13px] font-medium text-ink">{m.label}</span>
                <span className="block text-xs text-slate">{m.hint}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })

function EmailPreference() {
  const { q, save } = useEmailSettings()
  const s = q.data
  const options: { mode: EmailMode; label: string; hint: string }[] = [
    { mode: 'DAILY', label: 'Daily summary', hint: s ? `One email around ${hourLabel(s.digestHour)} with anything you haven't read.` : 'One email a day with anything you haven\'t read.' },
    { mode: 'INSTANT', label: 'As they happen', hint: 'Within about 15 minutes, grouped into one email.' },
    { mode: 'OFF', label: 'Off', hint: 'Only in WorkTrace.' },
  ]
  return (
    <fieldset className="h-fit rounded-lg border border-rule bg-surface p-5" disabled={q.isLoading || save.isPending}>
      <legend className="sr-only">Email</legend>
      <h2 className="text-sm font-semibold text-ink">Email</h2>
      <p className="mt-1 text-[13px] text-slate">For the notifications you have turned on above.</p>
      <div className="mt-4 space-y-2.5" role="radiogroup" aria-label="Email notifications">
        {options.map((o) => {
          const on = s?.mode === o.mode
          return (
            <label key={o.mode} className={cn('flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 transition-colors', on ? 'border-signal/50 bg-signal-wash' : 'border-rule hover:bg-paper')}>
              <input type="radio" name="email-mode" className="mt-1 accent-[var(--color-signal)]" checked={on} onChange={() => save.mutate(o.mode)} />
              <span>
                <span className="block text-[13px] font-medium text-ink">{o.label}</span>
                <span className="block text-xs text-slate">{o.hint}</span>
              </span>
            </label>
          )
        })}
      </div>
      {s && !s.emailConfigured && (
        <p className="mt-3 rounded-md bg-warn-wash px-3 py-2 text-xs text-warn">Email isn't set up for this WorkTrace yet, so nothing is sent. Your choice is saved for when it is.</p>
      )}
    </fieldset>
  )
}
