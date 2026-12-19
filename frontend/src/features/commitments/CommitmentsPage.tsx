import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ListChecks, MessageSquare, Plus, Search, Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast, portalOf } from '@/app/auth/types'
import { cn } from '@/lib/utils'
import { useProjects } from '@/features/workspace/api'
import { useCommitments, useSummary } from '@/features/workspace/work'
import { DeadlineText, PriorityText, StatusBadge } from './meta'
import { NewCommitmentDialog } from './NewCommitmentDialog'

const allLabel = {
  admin: { tab: 'Everyone', title: 'All commitments', description: (org: string) => `Everything ${org} has committed to.` },
  manager: { tab: 'My teams', title: 'Team commitments', description: () => 'Work in the departments and teams you manage.' },
  employee: { tab: 'My teams', title: "My teams' commitments", description: () => 'Work in your teams’ projects. You can update only your own.' },
} as const

export function CommitmentsPage() {
  const { activeOrg } = useAuth()
  const [params, setParams] = useSearchParams()
  const portal = portalOf(activeOrg?.role)
  // Employees start with their own work; managers and admins with everything they're responsible for.
  const defaultScope = portal === 'employee' ? 'mine' : 'all'
  const scope = params.get('scope') ?? defaultScope
  const due = params.get('due') ?? ''
  const owner = params.get('owner') ?? ''
  const [status, setStatus] = useState('open')
  const [projectId, setProjectId] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const list = useCommitments({ scope: owner ? 'all' : scope, ownerMemberId: owner || undefined, status: status || undefined, due: due || undefined, projectId: projectId || undefined, q: q.trim() || undefined })
  const summary = useSummary()
  const projects = useProjects()
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const s = summary.data
  const tiles = scope === 'mine'
    ? [{ k: '', label: 'Open', n: s?.mineOpen }, { k: 'week', label: 'Due in 7 days', n: s?.mineDueWeek }, { k: 'overdue', label: 'Overdue', n: s?.mineOverdue, danger: true }]
    : [{ k: '', label: 'Open', n: s?.orgOpen }, { k: 'overdue', label: 'Overdue', n: s?.orgOverdue, danger: true }]

  return (
    <div className="space-y-6">
      <PageHeader title={scope === 'mine' ? 'My commitments' : allLabel[portal].title}
        description={scope === 'mine' ? 'What you have agreed to deliver, across every project.' : allLabel[portal].description(activeOrg?.name ?? '')}
        actions={atLeast(activeOrg?.role, 'EMPLOYEE') && <Button onClick={() => setOpen(true)}><Plus /> New commitment</Button>} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-md bg-paper p-1 ring-1 ring-rule">
          {(portal === 'employee' ? [['mine', 'Mine'], ['all', 'My teams']] : [['all', allLabel[portal].tab], ['mine', 'Mine']]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={scope === id && !owner} onClick={() => { const p = new URLSearchParams(params); p.delete('owner'); if (id === defaultScope) p.delete('scope'); else p.set('scope', id!); setParams(p, { replace: true }) }}
              className={cn('rounded px-3 py-1 text-[13px]', scope === id ? 'bg-surface font-medium text-ink shadow-sm' : 'text-slate hover:text-ink')}>{label}</button>
          ))}
        </div>
        <div className="flex gap-2">
          {tiles.map((t) => (
            <button key={t.label} onClick={() => set('due', t.k)} aria-pressed={due === t.k}
              className={cn('rounded-md border px-3 py-1.5 text-left transition-colors', due === t.k ? 'border-signal bg-signal-wash' : 'border-rule bg-surface hover:border-rule-strong')}>
              <span className={cn('block text-lg font-semibold tabular-nums leading-tight', t.danger && (t.n ?? 0) > 0 ? 'text-danger' : 'text-ink')}>{t.n ?? '–'}</span>
              <span className="text-xs text-slate">{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <label className="relative w-full sm:w-64"><span className="sr-only">Search</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mist" />
          <Input className="h-9 pl-9" placeholder="Search commitments" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <Select aria-label="Status" className="h-9 w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">Open</option><option value="">All statuses</option><option value="CONFIRMED">Not started</option><option value="IN_PROGRESS">In progress</option>
          <option value="BLOCKED">Blocked</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option>
        </Select>
        <Select aria-label="Project" className="h-9 w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>

      {list.isPending ? <div className="h-40 animate-pulse rounded-lg border border-rule bg-surface" /> : list.data?.length ? (
        <div className="overflow-hidden rounded-lg border border-rule bg-surface">
          <table className="w-full text-left text-[13.5px]">
            <thead className="border-b border-rule bg-paper/60 text-xs text-mist">
              <tr><th className="px-4 py-2 font-medium">Commitment</th><th className="hidden px-3 py-2 font-medium md:table-cell">Owner</th><th className="px-3 py-2 font-medium">Deadline</th><th className="hidden px-3 py-2 font-medium sm:table-cell">Priority</th><th className="px-4 py-2 text-right font-medium">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {list.data.map((c) => (
                <tr key={c.id} className="group hover:bg-paper/60">
                  <td className="max-w-0 px-4 py-3">
                    <Link to={`/commitments/${c.id}`} className="block truncate font-medium text-ink group-hover:text-signal">{c.title}</Link>
                    <span className="flex items-center gap-2 text-xs text-mist">
                      <span className="truncate">{c.projectName}{c.meetingTitle && ` · ${c.meetingTitle}`}</span>
                      {c.verificationState === 'CONFIRMED_FROM_AI' && <Sparkles className="size-3 shrink-0" aria-label="From a meeting" />}
                      {c.commentCount > 0 && <span className="flex items-center gap-0.5"><MessageSquare className="size-3" />{c.commentCount}</span>}
                    </span>
                  </td>
                  <td className="hidden px-3 py-3 text-slate md:table-cell">{c.ownerName ?? '—'}</td>
                  <td className="px-3 py-3"><DeadlineText deadline={c.deadline} status={c.status} /></td>
                  <td className="hidden px-3 py-3 sm:table-cell"><PriorityText p={c.priority} /></td>
                  <td className="px-4 py-3 text-right"><StatusBadge status={c.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={ListChecks} title={scope === 'mine' ? 'Nothing assigned to you' : 'No commitments match'}>
          {scope === 'mine' ? 'Commitments appear here when a reviewer confirms one with you as owner, or when you create one.' : 'Try different filters, or confirm suggestions in the Review center.'}
        </EmptyState>
      )}
      <NewCommitmentDialog open={open} onOpenChange={setOpen} />
    </div>
  )
}
