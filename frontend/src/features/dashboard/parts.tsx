import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import { DeadlineText, StatusBadge } from '@/features/commitments/meta'
import type { WorkItem } from './types'

export function greeting(name: string) {
  const h = new Date().getHours()
  return `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}, ${name.split(' ')[0]}`
}

export function DashHeader({ title, sub, actions }: { title: string; sub: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.015em] text-ink">{title}</h1>
        <p className="mt-1 text-slate">{sub}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}

/** A number with what it counts; links to the list behind it when there is one. */
export function Stat({ label, value, note, tone, to }: { label: string; value: number | string; note?: ReactNode; tone?: 'danger' | 'warn'; to?: string }) {
  const body = (
    <>
      <p className="text-[13px] text-slate">{label}</p>
      <p className={cn('mt-1 text-[26px] font-semibold leading-none tracking-tight tabular-nums',
        tone === 'danger' && Number(value) > 0 ? 'text-danger' : tone === 'warn' && Number(value) > 0 ? 'text-warn' : 'text-ink')}>{value}</p>
      {note && <p className="mt-1.5 text-xs text-mist">{note}</p>}
    </>
  )
  const cls = 'block rounded-lg border border-rule bg-surface px-4 py-3.5'
  return to
    ? <Link to={to} className={cn(cls, 'transition-colors hover:border-rule-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/40')}>{body}</Link>
    : <div className={cls}>{body}</div>
}

export function Panel({ title, sub, action, children, className }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border border-rule bg-surface', className)}>
      <div className="flex items-start justify-between gap-3 border-b border-rule px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-slate">{sub}</p>}
        </div>
        {action}
      </div>
      <div className="px-5 py-3">{children}</div>
    </section>
  )
}

export function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="shrink-0 text-[13px] font-medium text-signal hover:underline">{children}</Link>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-[13px] text-mist">{children}</p>
}

/** Rows of commitments: what, whose, where, and when. */
export function WorkList({ items, empty, showOwner = true, showStatus = false }: { items: WorkItem[]; empty: string; showOwner?: boolean; showStatus?: boolean }) {
  if (!items.length) return <Empty>{empty}</Empty>
  return (
    <ul className="divide-y divide-rule">
      {items.map((c) => (
        <li key={c.id} className="flex items-start gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <Link to={`/commitments/${c.id}`} className="block truncate text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{c.title}</Link>
            <p className="truncate text-xs text-slate">{[showOwner ? c.ownerName ?? 'No owner' : null, c.projectName].filter(Boolean).join(' · ')}</p>
            {c.status === 'BLOCKED' && c.blockedReason && <p className="mt-0.5 text-xs text-danger">Blocked: {c.blockedReason}</p>}
          </div>
          <div className="shrink-0 text-right">
            {showStatus && <div className="mb-0.5"><StatusBadge status={c.status} /></div>}
            <DeadlineText deadline={c.deadline} status={c.status} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export const ago = (d: string | null) => {
  if (!d) return 'No updates yet'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`
}
