import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, GitFork, Lightbulb, Plus, X } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api } from '@/lib/api'
import { useProjects, useWorkspaceMutation } from '@/features/workspace/api'
import { useGraph, useLinks } from '@/features/workspace/work'
import { StatusBadge } from '@/features/commitments/meta'
import { DependencyGraph } from './DependencyGraph'
import { AddDependencyDialog } from './AddDependencyDialog'
import { RiskBadge, RiskReasons } from './RiskBadge'

export function DependenciesPage() {
  const { activeOrg } = useAuth()
  const canEdit = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const projects = useProjects()
  const [projectId, setProjectId] = useState('')
  const [show, setShow] = useState<'open' | 'all'>('open')
  const graph = useGraph(projectId || undefined, show)
  const [selected, setSelected] = useState<string | null>(null)
  const links = useLinks(selected ?? undefined)
  const [adding, setAdding] = useState<{ from?: string; to?: string; note?: string } | null>(null)
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const accept = useWorkspaceMutation<{ from: string; to: string; note: string }>((base, v) => api(`${base}/dependencies`, { method: 'POST', json: { fromCommitmentId: v.from, toCommitmentId: v.to, note: v.note } }), ['graph', 'links', 'risks'])

  const g = graph.data
  const title = (id: string) => g?.nodes.find((n) => n.id === id)?.title ?? ''
  const impact = useMemo(() => new Set(links.data?.downstream.map((d) => d.id) ?? []), [links.data])
  const upstream = useMemo(() => new Set(links.data?.upstream.map((d) => d.id) ?? []), [links.data])
  const suggestions = (g?.suggestions ?? []).filter((s) => !dismissed.has(`${s.fromId}>${s.toId}`))
  const node = g?.nodes.find((n) => n.id === selected)
  const counts = { HIGH: g?.nodes.filter((n) => n.risk.level === 'HIGH').length ?? 0, MEDIUM: g?.nodes.filter((n) => n.risk.level === 'MEDIUM').length ?? 0 }

  return (
    <div className="space-y-5">
      <PageHeader title="Dependencies" description="Which commitments wait on others, and what a delay could affect downstream."
        actions={canEdit && !!g?.nodes.length && <Button onClick={() => setAdding({})}><Plus /> Add dependency</Button>} />

      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Project" className="h-9 w-auto" value={projectId} onChange={(e) => { setProjectId(e.target.value); setSelected(null) }}>
          <option value="">All projects</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Select aria-label="Show" className="h-9 w-auto" value={show} onChange={(e) => setShow(e.target.value as 'open' | 'all')}>
          <option value="open">Open work (and anything linked)</option><option value="all">Everything, including completed</option>
        </Select>
        {!!g?.nodes.length && <span className="ml-auto text-[13px] text-slate">{g.nodes.length} commitments · {g.edges.length} links · <span className="text-danger">{counts.HIGH} high</span> · <span className="text-warn">{counts.MEDIUM} medium risk</span></span>}
      </div>

      {canEdit && suggestions.length > 0 && (
        <section className="space-y-2 rounded-lg border border-dashed border-signal/50 bg-signal-wash/50 p-3">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink"><Lightbulb className="size-4 text-signal" /> Suggested from what was said in meetings. Nothing is linked until you add it.</p>
          {suggestions.map((s) => (
            <div key={`${s.fromId}>${s.toId}`} className="flex flex-wrap items-center gap-2 rounded-md bg-surface px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1"><span className="font-medium text-ink">{title(s.fromId)}</span> <span className="text-slate">may wait for</span> <span className="font-medium text-ink">{title(s.toId)}</span>
                <span className="block text-xs text-mist">Said: “{s.phrase}”</span></span>
              <Button size="sm" disabled={accept.isPending} onClick={() => accept.mutate({ from: s.fromId, to: s.toId, note: s.reason })}>Add dependency</Button>
              <Button size="icon" variant="ghost" aria-label="Dismiss suggestion" onClick={() => setDismissed((d) => new Set(d).add(`${s.fromId}>${s.toId}`))}><X /></Button>
            </div>
          ))}
        </section>
      )}

      {graph.isPending ? <div className="h-[560px] animate-pulse rounded-lg border border-rule bg-surface" /> : !g?.nodes.length ? (
        <EmptyState icon={GitFork} title="No commitments to connect yet">Dependencies link confirmed commitments. Confirm some in the Review center, then come back to connect them.</EmptyState>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-2">
            <DependencyGraph nodes={g.nodes} edges={g.edges} selected={selected} impact={impact} upstream={upstream} onSelect={setSelected} />
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate">
              <span className="flex items-center gap-1.5"><span className="h-3 w-1 rounded bg-danger" />High risk</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-1 rounded bg-warn" />Medium</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-1 rounded bg-ok" />Low</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-1 rounded bg-rule-strong" />Unknown</span>
              <span>Arrows point from a prerequisite to the work waiting for it · dashed = related · click a card to see its impact</span>
            </div>
          </div>
          <aside className="rounded-lg border border-rule bg-surface p-4">
            {!node ? (
              <div className="space-y-2 text-[13px] text-slate">
                <p className="font-medium text-ink">Select a commitment</p>
                <p>See what it waits for, what would be affected if it slips, and why it carries the risk label it does.</p>
                <p className="text-xs text-mist">Risk labels come from fixed rules (overdue, blocked, delayed prerequisites, conflicting or repeatedly moved deadlines). They point to things worth a look and are not predictions about people.</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="mb-1 flex flex-wrap items-center gap-2"><StatusBadge status={node.status} /><RiskBadge level={node.risk.level} /></div>
                  <h2 className="font-semibold text-ink">{node.title}</h2>
                  <p className="text-xs text-mist">{node.ownerName ?? 'No owner'} · {node.projectName}</p>
                </div>
                <RiskReasons risk={node.risk} compact />
                {links.data && (
                  <>
                    <div>
                      <h3 className="mb-1 text-xs font-medium text-mist">If this slips, it could affect ({links.data.downstream.length})</h3>
                      {links.data.downstream.length ? (
                        <ul className="space-y-1 text-[13px]">{links.data.downstream.map((d) => (
                          <li key={d.id} className="flex items-center gap-2"><span className="w-4 text-right text-xs text-mist">{d.depth}</span><button className="truncate text-left text-ink hover:text-signal" onClick={() => setSelected(d.id)}>{d.title}</button></li>
                        ))}</ul>
                      ) : <p className="text-[13px] text-mist">Nothing waits for this.</p>}
                    </div>
                    <div>
                      <h3 className="mb-1 text-xs font-medium text-mist">Waits for ({links.data.upstream.length})</h3>
                      {links.data.upstream.length ? (
                        <ul className="space-y-1 text-[13px]">{links.data.upstream.map((d) => (
                          <li key={d.id} className="flex items-center gap-2"><span className="w-4 text-right text-xs text-mist">{d.depth}</span><button className="truncate text-left text-ink hover:text-signal" onClick={() => setSelected(d.id)}>{d.title}</button></li>
                        ))}</ul>
                      ) : <p className="text-[13px] text-mist">No prerequisites.</p>}
                    </div>
                  </>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm"><Link to={`/commitments/${node.id}`}>Open commitment <ArrowRight /></Link></Button>
                  {canEdit && <Button size="sm" variant="secondary" onClick={() => setAdding({ from: node.id })}><Plus /> It waits for…</Button>}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
      <AddDependencyDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} options={g?.nodes ?? []} defaultFrom={adding?.from} defaultTo={adding?.to} defaultNote={adding?.note} />
    </div>
  )
}
