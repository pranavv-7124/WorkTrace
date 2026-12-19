import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarRange, Check, Copy, Download, FolderKanban, Printer, Quote } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useOrgBase, useProjects } from '@/features/workspace/api'
import { sourceLine, toMarkdown } from './markdown'
import type { Report, ReportKind, RItem } from './types'

const KINDS: { kind: ReportKind; label: string; hint: string; icon: typeof CalendarRange }[] = [
  { kind: 'weekly', label: 'Weekly summary', hint: "What was finished, agreed and decided, and what's late or coming up.", icon: CalendarRange },
  { kind: 'project', label: 'Project report', hint: 'Where one project stands, with its decisions and meetings.', icon: FolderKanban },
  { kind: 'overdue', label: 'Overdue', hint: 'Everything past its deadline, by owner, with what waits on it.', icon: AlertTriangle },
]
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const fmt = (s: string | null) => (s ? new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '')

export function ReportsPage() {
  const { orgId, base } = useOrgBase()
  const projects = useProjects()
  const [kind, setKind] = useState<ReportKind>('weekly')
  const [to, setTo] = useState(iso(Date.now()))
  const [from, setFrom] = useState(iso(Date.now() - 6 * 86_400_000))
  const [projectId, setProjectId] = useState('')
  const [copied, setCopied] = useState(false)
  const pid = kind === 'project' ? projectId || projects.data?.[0]?.id || '' : projectId
  const params = new URLSearchParams({ ...(kind === 'weekly' ? { from, to } : {}), ...(pid ? { projectId: pid } : {}) }).toString()
  const report = useQuery({
    queryKey: ['report', orgId, kind, params], queryFn: () => api<Report>(`${base}/reports/${kind}?${params}`),
    enabled: !!orgId && (kind !== 'project' || !!pid) && (kind !== 'weekly' || from <= to), placeholderData: (p) => p,
  })
  const md = useMemo(() => (report.data ? toMarkdown(report.data) : ''), [report.data])
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
    a.download = `${report.data!.title.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase()}-${iso(Date.now())}.md`
    a.click(); URL.revokeObjectURL(a.href)
  }
  const copy = async () => { await navigator.clipboard.writeText(md); setCopied(true); setTimeout(() => setCopied(false), 1500) }

  return (
    <div className="space-y-6">
      <div className="print:hidden"><PageHeader title="Reports" description="Status reports assembled from confirmed records. Each line links to the meeting and quote it came from." /></div>
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside className="space-y-5 print:hidden">
          <div role="radiogroup" aria-label="Report" className="space-y-2">
            {KINDS.map((k) => (
              <button key={k.kind} role="radio" aria-checked={kind === k.kind} onClick={() => setKind(k.kind)}
                className={cn('flex w-full gap-3 rounded-lg border p-3 text-left transition-colors', kind === k.kind ? 'border-signal bg-signal-wash' : 'border-rule bg-surface hover:border-rule-strong')}>
                <k.icon className={cn('mt-0.5 size-4 shrink-0', kind === k.kind ? 'text-signal' : 'text-mist')} />
                <span><span className="block text-[13.5px] font-medium text-ink">{k.label}</span><span className="block text-xs text-slate">{k.hint}</span></span>
              </button>
            ))}
          </div>
          <div className="space-y-3 rounded-lg border border-rule bg-surface p-4">
            {kind === 'weekly' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate">From<Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="mt-1 h-9" /></label>
                <label className="text-xs text-slate">To<Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="mt-1 h-9" /></label>
              </div>
            )}
            <label className="block text-xs text-slate">Project
              <Select value={pid} onChange={(e) => setProjectId(e.target.value)} className="mt-1 h-9">
                {kind !== 'project' && <option value="">All projects</option>}
                {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled={!report.data} onClick={() => window.print()}><Printer className="size-3.5" /> Print or save PDF</Button>
            <Button variant="secondary" size="sm" disabled={!report.data} onClick={download}><Download className="size-3.5" /> Markdown</Button>
            <Button variant="ghost" size="sm" disabled={!report.data} onClick={copy}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? 'Copied' : 'Copy'}</Button>
          </div>
        </aside>

        <article className={cn('report-print rounded-lg border border-rule bg-surface px-6 py-8 sm:px-10 print:border-0 print:p-0', report.isFetching && 'opacity-70')}>
          {kind === 'project' && !pid ? <p className="text-sm text-mist">Create a project first, then its report appears here.</p>
            : !report.data ? <p className="text-sm text-mist">{report.isError ? 'The report could not be built.' : 'Building the report…'}</p>
            : <ReportView r={report.data} />}
        </article>
      </div>
    </div>
  )
}

function ReportView({ r }: { r: Report }) {
  const count = r.sections.reduce((n, s) => n + s.items.length, 0)
  return (
    <>
      <header className="border-b border-rule pb-5">
        <p className="text-[13px] text-slate">{r.organization}</p>
        <h2 className="mt-1 font-serif text-[28px] font-semibold leading-tight text-ink">{r.title}</h2>
        <p className="mt-2 text-[13px] text-slate">
          {r.period && <>{fmt(r.period.from)} to {fmt(r.period.to)} · </>}
          {r.project && <>Owner {r.project.owner ?? 'not set'} · {r.project.status.toLowerCase()}{r.project.target ? ` · target ${fmt(r.project.target)}` : ''} · </>}
          {r.kind === 'overdue' && <>{r.total} overdue · </>}
          Generated {new Date(r.generatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
        </p>
        {r.kind === 'weekly' && <SummaryLine r={r} />}
      </header>
      {count === 0 && r.kind === 'overdue' ? <p className="mt-6 font-serif text-lg text-ink">Nothing is overdue. Every open commitment is within its deadline.</p> : (
        <div className="mt-2 divide-y divide-rule">
          {r.sections.map((s) => (
            <section key={s.key} className="py-6">
              <h3 className="flex items-baseline gap-2 text-[15px] font-semibold text-ink">{s.title}<span className="text-[13px] font-normal text-mist">{s.items.length}</span></h3>
              {s.note && <p className="mt-0.5 text-xs text-mist">{s.note}</p>}
              {s.items.length ? <ul className="mt-3 space-y-4">{s.items.map((i) => <Item key={i.id} i={i} />)}</ul> : <p className="mt-2 text-[13px] text-mist">{s.empty}</p>}
            </section>
          ))}
        </div>
      )}
      <footer className="border-t border-rule pt-4 text-xs text-mist">Every line comes from a confirmed record. Quotes are the exact words a reviewer confirmed it from.</footer>
    </>
  )
}

function SummaryLine({ r }: { r: Report }) {
  const n = (k: string) => r.sections.find((s) => s.key === k)?.items.length ?? 0
  const parts = [`${n('completed')} completed`, `${n('new')} newly confirmed`, `${n('decisions')} ${n('decisions') === 1 ? 'decision' : 'decisions'}`]
  const late = n('overdue'), blocked = n('blocked')
  return <p className="mt-4 font-serif text-[17px] leading-relaxed text-ink">{parts.join(', ')}. {late || blocked ? `${late} overdue and ${blocked} blocked right now.` : 'Nothing is overdue or blocked.'}</p>
}

function Item({ i }: { i: RItem }) {
  if (i.type === 'meeting') {
    return (
      <li className="text-[13.5px]">
        <Link to={`/meetings/${i.id}`} className="font-medium text-ink hover:text-signal hover:underline">{i.title}</Link>
        <span className="text-slate"> · {i.project} · {fmt(i.date)} · {i.confirmed} confirmed{i.pending ? `, ${i.pending} waiting for review` : ''}</span>
      </li>
    )
  }
  const href = i.type === 'commitment' ? `/commitments/${i.id}` : '/decisions'
  const meta = i.type === 'commitment'
    ? [i.owner ?? 'No owner', i.project, i.status === 'COMPLETED' ? `completed ${fmt(i.completedAt)}` : i.deadline ? `due ${fmt(i.deadline)}` : 'no deadline']
    : [i.owner ?? 'No owner', i.project, i.decidedOn ? `decided ${fmt(i.decidedOn)}` : '']
  return (
    <li className="break-inside-avoid">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Link to={href} className="text-[14px] font-medium text-ink hover:text-signal hover:underline">{i.title}</Link>
        {i.type === 'commitment' && i.daysOverdue ? <span className="text-xs font-medium text-danger">{i.daysOverdue} {i.daysOverdue === 1 ? 'day' : 'days'} overdue</span> : null}
        {i.type === 'commitment' && i.status === 'BLOCKED' && <span className="text-xs font-medium text-danger">Blocked</span>}
      </div>
      <p className="text-[13px] text-slate">{meta.filter(Boolean).join(' · ')}
        {i.type === 'commitment' && i.waitingOnThis > 0 && <> · <span className="text-ink">{i.waitingOnThis} {i.waitingOnThis === 1 ? 'commitment waits' : 'commitments wait'} on this</span></>}
      </p>
      {i.type === 'commitment' && i.status === 'BLOCKED' && i.blockedReason && <p className="mt-1 text-[13px] text-ink">Reason: {i.blockedReason}</p>}
      {i.evidence?.quote ? (
        <blockquote className="mt-2 flex gap-2 border-l-2 border-rule-strong pl-3">
          <Quote className="mt-1 size-3 shrink-0 text-mist" aria-hidden />
          <span>
            <span className="font-serif text-[14px] italic text-ink">{i.evidence.quote}</span>
            <span className="mt-0.5 block text-xs text-mist">
              {i.evidence.speaker && <>{i.evidence.speaker} · </>}
              {i.evidence.meetingId ? <Link to={`/meetings/${i.evidence.meetingId}`} className="hover:text-signal hover:underline">{sourceLine(i.evidence)}</Link> : sourceLine(i.evidence)}
            </span>
          </span>
        </blockquote>
      ) : i.type === 'commitment' && i.verification === 'MANUAL' ? <p className="mt-1 text-xs text-mist">Added by hand, not from a meeting.</p> : null}
    </li>
  )
}
