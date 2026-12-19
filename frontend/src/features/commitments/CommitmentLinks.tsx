import { useState } from 'react'
import { Link } from 'react-router'
import { Lightbulb, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api } from '@/lib/api'
import { useWorkspaceMutation } from '@/features/workspace/api'
import { useCommitments, useLinks, type LinkRef } from '@/features/workspace/work'
import { RiskBadge, RiskReasons } from '@/features/dependencies/RiskBadge'
import { AddDependencyDialog } from '@/features/dependencies/AddDependencyDialog'
import { DeadlineText, StatusBadge } from './meta'

function Row({ r, onRemove }: { r: LinkRef; onRemove?: () => void }) {
  return (
    <li className="flex items-center gap-2 py-1.5 text-[13px]">
      {r.depth && r.depth > 1 ? <span className="w-12 shrink-0 text-xs text-mist">{r.depth} steps</span> : <span className="w-12 shrink-0 text-xs text-mist">direct</span>}
      <Link to={`/commitments/${r.id}`} className="min-w-0 flex-1 truncate text-ink hover:text-signal">{r.title}</Link>
      <DeadlineText deadline={r.deadline} status={r.status} />
      <StatusBadge status={r.status} />
      {onRemove && <button aria-label={`Remove link to ${r.title}`} onClick={onRemove} className="text-mist hover:text-danger"><X className="size-3.5" /></button>}
    </li>
  )
}

export function CommitmentLinks({ id }: { id: string }) {
  const { activeOrg } = useAuth()
  const canEdit = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const links = useLinks(id)
  const all = useCommitments({ scope: 'all' })
  const [adding, setAdding] = useState<{ from?: string; to?: string; note?: string } | null>(null)
  const remove = useWorkspaceMutation<string>((base, edgeId) => api(`${base}/dependencies/${edgeId}`, { method: 'DELETE' }), ['links', 'graph', 'risks'])
  const accept = useWorkspaceMutation<{ from: string; to: string; note: string }>((base, v) => api(`${base}/dependencies`, { method: 'POST', json: { fromCommitmentId: v.from, toCommitmentId: v.to, note: v.note } }), ['links', 'graph', 'risks'])
  const l = links.data
  if (!l) return null

  return (
    <section className="space-y-4">
      <div className="rounded-lg border border-rule bg-surface p-4">
        <div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold">Risk</h2><RiskBadge level={l.risk.level} /></div>
        <RiskReasons risk={l.risk} />
        <p className="mt-3 text-[11.5px] text-mist">Based on fixed rules. A risk label is a prompt to check in, not proof that a deadline will be missed.</p>
      </div>

      <div className="rounded-lg border border-rule bg-surface p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Dependencies</h2>
          {canEdit && <Button size="sm" variant="secondary" onClick={() => setAdding({ from: id })}><Plus /> Waits for…</Button>}
        </div>
        {l.suggestions.filter((s) => s.fromId === id).map((s) => (
          <div key={s.toId} className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-dashed border-signal/50 bg-signal-wash/50 px-3 py-2 text-[13px]">
            <Lightbulb className="size-4 text-signal" />
            <span className="min-w-0 flex-1">May wait for <span className="font-medium text-ink">{s.toTitle}</span><span className="block text-xs text-mist">Said in the meeting: “{s.phrase}”</span></span>
            {canEdit && <Button size="sm" onClick={() => accept.mutate({ from: s.fromId, to: s.toId, note: s.reason })}>Add</Button>}
          </div>
        ))}
        <h3 className="text-xs font-medium text-mist">Waits for</h3>
        {l.upstream.length ? <ul className="divide-y divide-rule">{l.upstream.map((r) => <Row key={r.id} r={r} onRemove={canEdit && r.edgeId ? () => remove.mutate(r.edgeId!) : undefined} />)}</ul>
          : <p className="py-1.5 text-[13px] text-mist">Nothing. It can be finished independently.</p>}
        <h3 className="mt-3 text-xs font-medium text-mist">Needed by: what could be affected if this slips</h3>
        {l.downstream.length ? <ul className="divide-y divide-rule">{l.downstream.map((r) => <Row key={r.id} r={r} onRemove={canEdit && r.edgeId ? () => remove.mutate(r.edgeId!) : undefined} />)}</ul>
          : <p className="py-1.5 text-[13px] text-mist">No other commitment waits for this one.</p>}
        {l.related.length > 0 && (<><h3 className="mt-3 text-xs font-medium text-mist">Related</h3><ul className="divide-y divide-rule">{l.related.map((r) => <Row key={r.id} r={r} onRemove={canEdit && r.edgeId ? () => remove.mutate(r.edgeId!) : undefined} />)}</ul></>)}
        {l.decisions.length > 0 && (<><h3 className="mt-3 text-xs font-medium text-mist">Carries out these decisions</h3>
          <ul className="text-[13px]">{l.decisions.map((d) => <li key={d.id} className="py-1"><Link to="/decisions" className="text-ink hover:text-signal">{d.title}</Link></li>)}</ul></>)}
      </div>
      <AddDependencyDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} options={(all.data ?? []).map((c) => ({ id: c.id, title: c.title }))} defaultFrom={adding?.from} />
    </section>
  )
}
