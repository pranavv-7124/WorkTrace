import { useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { BarChart3 } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Select } from '@/components/ui/form'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useOrgBase, useProjects } from '@/features/workspace/api'
import { statusMeta } from '@/features/commitments/meta'
import type { CommitmentStatus } from '@/features/workspace/work'
import { BarList, ChartCard, DataTable, GroupedColumns, Legend, SegmentedBar } from './charts'

export interface Analytics {
  days: number
  totals: { open: number; blocked: number; overdue: number; no_deadline: number; created: number; completed: number; completed_with_deadline: number; completed_on_time: number; rescheduled: number; avg_days_to_complete: number }
  weekly: { week: string; created: number; completed: number }[]
  status: { status: CommitmentStatus; n: number }[]
  owners: { memberId: string | null; name: string; open: number; overdue: number; blocked: number; completed: number; onTime: number; withDeadline: number }[]
  projects: { projectId: string; name: string; open: number; overdue: number; blocked: number; completed: number }[]
  review: { status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'AMBIGUOUS' | 'MERGED'; n: number }[]
}

const MIN_SAMPLE = 3 // below this, a rate says more about chance than about the team
const RANGES = [30, 90, 180] as const
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

function useAnalytics(days: number, projectId: string) {
  const { orgId, base } = useOrgBase()
  const qs = `days=${days}${projectId ? `&projectId=${projectId}` : ''}`
  return useQuery({ queryKey: ['analytics', orgId, days, projectId], queryFn: () => api<Analytics>(`${base}/analytics?${qs}`), enabled: !!orgId, placeholderData: (p) => p })
}

function Stat({ label, value, note, tone }: { label: string; value: string | number; note?: string; tone?: 'danger' }) {
  return (
    <div className="rounded-lg border border-rule bg-surface px-4 py-3.5">
      <p className="text-[13px] text-slate">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tracking-tight', tone === 'danger' && Number(value) > 0 ? 'text-danger' : 'text-ink')}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-mist">{note}</p>}
    </div>
  )
}

export function AnalyticsPage() {
  const [days, setDays] = useState<number>(90)
  const [projectId, setProjectId] = useState('')
  const projects = useProjects()
  const q = useAnalytics(days, projectId)
  const a = q.data
  const t = a?.totals
  const hasData = !!t && (t.open + t.completed + t.created > 0)

  return (
    <div className="space-y-6">
      <PageHeader title="Analytics" description="How commitments move through the organization, counted from confirmed records only." />

      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Time range" className="flex rounded-md border border-rule-strong bg-surface p-0.5 text-[13px]">
          {RANGES.map((r) => (
            <button key={r} role="radio" aria-checked={days === r} onClick={() => setDays(r)}
              className={cn('rounded px-3 py-1', days === r ? 'bg-signal text-on-ink' : 'text-slate hover:text-ink')}>Last {r} days</button>
          ))}
        </div>
        <Select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-9 w-56">
          <option value="">All projects</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        {q.isFetching && <span className="text-xs text-mist">Updating…</span>}
      </div>

      {q.isLoading ? <p className="text-sm text-mist">Loading…</p> : !hasData || !a || !t ? (
        <EmptyState icon={BarChart3} title="Nothing to measure yet">
          Analytics count confirmed commitments. Process a meeting and confirm what was agreed in the Review center, and the charts fill in from those records. WorkTrace never shows sample numbers.
        </EmptyState>
      ) : <Dashboard a={a} />}
    </div>
  )
}

function Dashboard({ a }: { a: Analytics }) {
  const t = a.totals
  const onTimeKnown = t.completed_with_deadline >= MIN_SAMPLE
  const weekly = a.weekly.map((w) => ({ ...w, label: shortDate(w.week), detail: `of ${shortDate(w.week)}` }))
  const series = [
    { key: 'created', label: 'Confirmed', color: 'var(--viz-1)' },
    { key: 'completed', label: 'Completed', color: 'var(--viz-2)' },
  ]
  const reviewOrder = [
    { key: 'CONFIRMED', label: 'Confirmed', color: 'var(--viz-1)' },
    { key: 'MERGED', label: 'Merged as duplicate', color: 'var(--viz-3)' },
    { key: 'AMBIGUOUS', label: 'Marked ambiguous', color: 'var(--viz-4)' },
    { key: 'REJECTED', label: 'Rejected', color: 'var(--viz-2)' },
    { key: 'PENDING', label: 'Not reviewed yet', color: 'var(--viz-axis)' },
  ] as const
  const rv = Object.fromEntries(a.review.map((r) => [r.status, r.n])) as Record<string, number>
  const decided = (rv.CONFIRMED ?? 0) + (rv.REJECTED ?? 0)
  const statusRows = (['IN_PROGRESS', 'CONFIRMED', 'BLOCKED'] as const).map((s) => ({ label: s === 'CONFIRMED' ? 'Not started' : statusMeta[s].label, value: a.status.find((x) => x.status === s)?.n ?? 0 }))

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Open" value={t.open} note={t.no_deadline ? `${t.no_deadline} without a deadline` : 'All have deadlines'} />
        <Stat label="Overdue now" value={t.overdue} tone="danger" note={t.blocked ? `${t.blocked} blocked` : 'None blocked'} />
        <Stat label={`Completed, ${a.days} days`} value={t.completed} note={`${t.created} confirmed in the same period`} />
        <Stat label="Finished by the deadline" value={onTimeKnown ? `${Math.round((t.completed_on_time / t.completed_with_deadline) * 100)}%` : '—'}
          note={onTimeKnown ? `${t.completed_on_time} of ${t.completed_with_deadline} with a deadline` : `Needs ${MIN_SAMPLE}+ completed with a deadline (${t.completed_with_deadline} so far)`} />
        <Stat label="Days to complete" value={t.completed ? t.avg_days_to_complete : '—'} note={t.completed ? `Average, confirmation to done${t.rescheduled ? ` · ${t.rescheduled} rescheduled` : ''}` : 'No completions yet'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <ChartCard title="Confirmed and completed, by week" subtitle="Are commitments being closed as fast as they're made?"
          table={<DataTable head={['Week of', 'Confirmed', 'Completed']} rows={weekly.map((w) => [w.label, w.created, w.completed])} />}>
          <GroupedColumns data={weekly} series={series} categoryLabel="Week" ariaLabel="Commitments confirmed and completed per week" />
          <Legend items={series.map((s) => ({ label: s.label, color: s.color, value: weekly.reduce((n, w) => n + Number(w[s.key as 'created']), 0) }))} />
        </ChartCard>

        <ChartCard title="Open work by status" subtitle="Right now, regardless of the time range."
          table={<DataTable head={['Status', 'Commitments']} rows={statusRows.map((r) => [r.label, r.value])} />}>
          <BarList rows={statusRows} />
          <p className="mt-4 text-xs text-mist">{t.overdue} of {t.open} open {t.open === 1 ? 'commitment is' : 'commitments are'} past the deadline. <Link to="/dependencies" className="text-signal hover:underline">See what they affect</Link></p>
        </ChartCard>
      </div>

      <ChartCard title="What happened to AI suggestions" subtitle={decided >= MIN_SAMPLE
        ? <>Reviewers confirmed {Math.round(((rv.CONFIRMED ?? 0) / decided) * 100)}% of the items they decided on. Nothing became a record without a person confirming it.</>
        : 'Every extracted item waits for a person; this shows what reviewers decided.'}
        table={<DataTable head={['Outcome', 'Items']} rows={reviewOrder.map((r) => [r.label, rv[r.key] ?? 0])} />}>
        {a.review.length ? <SegmentedBar ariaLabel="Review outcomes for extracted items" parts={reviewOrder.map((r) => ({ label: r.label, value: rv[r.key] ?? 0, color: r.color }))} />
          : <p className="text-[13px] text-mist">No meetings were processed in this period.</p>}
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-rule bg-surface p-5">
          <h2 className="text-sm font-semibold text-ink">Workload by owner</h2>
          <p className="mt-0.5 text-[13px] text-slate">Counts to balance work, not scores. Overdue work often waits on someone else; check dependencies before drawing conclusions.</p>
          <table className="mt-4 w-full text-[13px]">
            <thead><tr className="border-b border-rule text-left text-xs text-mist">
              <th className="py-1.5 font-medium">Owner</th><th className="py-1.5 font-medium">Open</th><th className="py-1.5 text-right font-medium">Overdue</th><th className="py-1.5 text-right font-medium">Done</th><th className="py-1.5 text-right font-medium">By deadline</th>
            </tr></thead>
            <tbody>
              {a.owners.map((o) => {
                const max = Math.max(1, ...a.owners.map((x) => x.open))
                return (
                  <tr key={o.memberId ?? 'none'} className="border-b border-rule last:border-0">
                    <td className={cn('py-2 pr-3', o.memberId ? 'text-ink' : 'italic text-warn')}>{o.name}</td>
                    <td className="w-[34%] py-2 pr-3"><span className="flex items-center gap-2">
                      <span className="h-2.5 rounded-r bg-[var(--viz-1)]" style={{ width: `${(o.open / max) * 70}%`, minWidth: o.open ? 3 : 0 }} /><span className="tabular-nums">{o.open}</span>
                    </span></td>
                    <td className={cn('py-2 text-right tabular-nums', o.overdue ? 'text-danger' : 'text-mist')}>{o.overdue}</td>
                    <td className="py-2 text-right tabular-nums">{o.completed}</td>
                    <td className="py-2 text-right tabular-nums text-slate">{o.withDeadline ? `${o.onTime} of ${o.withDeadline}` : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>

        <section className="rounded-lg border border-rule bg-surface p-5">
          <h2 className="text-sm font-semibold text-ink">Projects</h2>
          <p className="mt-0.5 text-[13px] text-slate">Sorted by overdue work. Done counts completions in the selected range.</p>
          <DataTableLinks rows={a.projects} />
        </section>
      </div>
    </>
  )
}

function DataTableLinks({ rows }: { rows: Analytics['projects'] }) {
  return (
    <table className="mt-4 w-full text-[13px]">
      <thead><tr className="border-b border-rule text-left text-xs text-mist">
        <th className="py-1.5 font-medium">Project</th><th className="py-1.5 text-right font-medium">Open</th><th className="py-1.5 text-right font-medium">Overdue</th><th className="py-1.5 text-right font-medium">Blocked</th><th className="py-1.5 text-right font-medium">Done</th>
      </tr></thead>
      <tbody>{rows.map((p) => (
        <tr key={p.projectId} className="border-b border-rule last:border-0">
          <td className="py-2"><Link to={`/projects/${p.projectId}`} className="text-ink hover:text-signal hover:underline">{p.name}</Link></td>
          <td className="py-2 text-right tabular-nums">{p.open}</td>
          <td className={cn('py-2 text-right tabular-nums', p.overdue ? 'text-danger' : 'text-mist')}>{p.overdue}</td>
          <td className={cn('py-2 text-right tabular-nums', p.blocked ? 'text-danger' : 'text-mist')}>{p.blocked}</td>
          <td className="py-2 text-right tabular-nums">{p.completed}</td>
        </tr>
      ))}</tbody>
    </table>
  )
}
