import { Badge } from '@/components/ui/badge'
import type { CommitmentStatus, Priority } from '@/features/workspace/work'
import { cn } from '@/lib/utils'

export const statusMeta: Record<CommitmentStatus, { label: string; tone: 'neutral' | 'signal' | 'ok' | 'warn' | 'danger'; verb: string }> = {
  DRAFT: { label: 'Draft', tone: 'neutral', verb: 'Move to draft' },
  PENDING_CONFIRMATION: { label: 'Awaiting confirmation', tone: 'warn', verb: 'Request confirmation' },
  CONFIRMED: { label: 'Not started', tone: 'neutral', verb: 'Mark not started' },
  IN_PROGRESS: { label: 'In progress', tone: 'signal', verb: 'Start work' },
  BLOCKED: { label: 'Blocked', tone: 'danger', verb: 'Mark blocked' },
  COMPLETED: { label: 'Completed', tone: 'ok', verb: 'Mark completed' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', verb: 'Cancel' },
  REJECTED: { label: 'Rejected', tone: 'neutral', verb: 'Reject' },
}
export const StatusBadge = ({ status }: { status: CommitmentStatus }) => <Badge tone={statusMeta[status].tone}>{statusMeta[status].label}</Badge>

export const priorityMeta: Record<Priority, { label: string; cls: string }> = {
  LOW: { label: 'Low', cls: 'text-mist' }, MEDIUM: { label: 'Medium', cls: 'text-slate' },
  HIGH: { label: 'High', cls: 'text-warn' }, CRITICAL: { label: 'Critical', cls: 'text-danger font-medium' },
}
export const PriorityText = ({ p }: { p: Priority }) => <span className={cn('text-xs', priorityMeta[p].cls)}>{priorityMeta[p].label}</span>

const OPEN: CommitmentStatus[] = ['CONFIRMED', 'IN_PROGRESS', 'BLOCKED']
/** Deadline label with urgency colour. Only open commitments can be overdue. */
export function DeadlineText({ deadline, status }: { deadline: string | null; status: CommitmentStatus }) {
  if (!deadline) return <span className="text-xs text-mist">No deadline</span>
  const d = new Date(deadline + 'T00:00:00')
  const days = Math.round((d.getTime() - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  const open = OPEN.includes(status)
  const label = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  const rel = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days < 0 ? `${-days}d overdue` : `in ${days}d`
  return (
    <span className={cn('text-xs', open && days < 0 ? 'font-medium text-danger' : open && days <= 2 ? 'text-warn' : 'text-slate')}>
      {label}{open && <span className="ml-1 opacity-80">({rel})</span>}
    </span>
  )
}
