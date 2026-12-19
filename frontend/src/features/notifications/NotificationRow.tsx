import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import { linkFor, TYPE_META, type Notification } from './api'

export function timeAgo(d: string) {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  const days = Math.floor(s / 86_400)
  return days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function NotificationRow({ n, onOpen, compact }: { n: Notification; onOpen: (n: Notification) => void; compact?: boolean }) {
  const m = TYPE_META[n.type]
  const unread = !n.readAt
  return (
    <Link to={linkFor(n)} onClick={() => onOpen(n)}
      className={cn('group flex items-start gap-3 rounded-md px-3 outline-none transition-colors hover:bg-paper focus-visible:bg-paper focus-visible:ring-2 focus-visible:ring-signal/40', compact ? 'py-2' : 'py-3')}>
      <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-full', m.tone)}><m.icon className="size-3.5" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn('truncate text-[13.5px] text-ink', unread && 'font-semibold')}>{n.title}</span>
          <span className="ml-auto shrink-0 text-xs text-mist">{timeAgo(n.occurredAt)}</span>
        </span>
        <span className={cn('mt-0.5 block text-[13px] text-slate', compact && 'line-clamp-2')}>{n.body}</span>
        {!compact && <span className="mt-1 block text-xs text-mist">{m.label}</span>}
      </span>
      <span className={cn('mt-2 size-2 shrink-0 rounded-full', unread ? 'bg-signal' : 'bg-transparent')} aria-label={unread ? 'Unread' : undefined} />
    </Link>
  )
}
