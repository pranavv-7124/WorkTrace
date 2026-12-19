import { useState } from 'react'
import { Link } from 'react-router'
import { Gavel, Quote } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Select } from '@/components/ui/form'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api } from '@/lib/api'
import { fmtDate } from '@/lib/format'
import { useProjects, useWorkspaceMutation } from '@/features/workspace/api'
import { useCommitments, useDecisionLinks, useDecisionProgress, useDecisions, type Decision } from '@/features/workspace/work'
import { StatusBadge } from '@/features/commitments/meta'
import { X } from 'lucide-react'

function LinkedWork({ decision, canLink }: { decision: Decision; canLink: boolean }) {
  const links = useDecisionLinks(decision.id)
  const all = useCommitments({ scope: 'all', projectId: decision.projectId })
  const add = useWorkspaceMutation<string>((base, cid) => api(`${base}/decisions/${decision.id}/commitments`, { method: 'POST', json: { commitmentId: cid } }), ['decision-links', 'decisions-progress', 'links'])
  const remove = useWorkspaceMutation<string>((base, linkId) => api(`${base}/decisions/${decision.id}/commitments/${linkId}`, { method: 'DELETE' }), ['decision-links', 'decisions-progress', 'links'])
  const linked = new Set(links.data?.map((l) => l.id))
  return (
    <div className="mt-3 border-t border-rule pt-3">
      <h3 className="mb-1 text-xs font-medium text-mist">Work carrying out this decision</h3>
      {links.data?.length ? (
        <ul className="space-y-1">
          {links.data.map((l) => (
            <li key={l.linkId} className="flex items-center gap-2 text-[13px]">
              <Link to={`/commitments/${l.id}`} className="min-w-0 flex-1 truncate text-ink hover:text-signal">{l.title}</Link>
              <span className="text-xs text-mist">{l.ownerName ?? 'No owner'}</span><StatusBadge status={l.status} />
              {canLink && <button aria-label={`Unlink ${l.title}`} onClick={() => remove.mutate(l.linkId)} className="text-mist hover:text-danger"><X className="size-3.5" /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-[13px] text-warn">No commitments carry out this decision yet.</p>}
      {canLink && (
        <Select aria-label={`Link a commitment to ${decision.title}`} className="mt-2 h-8 w-full max-w-sm text-[13px]" value="" onChange={(e) => e.target.value && add.mutate(e.target.value)}>
          <option value="">Link a commitment from {decision.projectName}…</option>
          {all.data?.filter((c) => !linked.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </Select>
      )}
    </div>
  )
}

const implLabel: Record<Decision['implementationStatus'], { label: string; tone: 'neutral' | 'signal' | 'ok' | 'warn' }> = {
  NOT_STARTED: { label: 'Not started', tone: 'warn' }, IN_PROGRESS: { label: 'Being implemented', tone: 'signal' },
  IMPLEMENTED: { label: 'Implemented', tone: 'ok' }, ABANDONED: { label: 'Abandoned', tone: 'neutral' },
}

export function DecisionsPage() {
  const { activeOrg } = useAuth()
  const canEdit = atLeast(activeOrg?.role, 'MANAGER')
  const [status, setStatus] = useState('')
  const [projectId, setProjectId] = useState('')
  const list = useDecisions({ status: status || undefined, projectId: projectId || undefined })
  const projects = useProjects()
  const progress = useDecisionProgress()
  const canLink = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const update = useWorkspaceMutation<{ id: string; implementationStatus: string }>((base, v) => api(`${base}/decisions/${v.id}`, { method: 'PATCH', json: { implementationStatus: v.implementationStatus } }), ['decisions'])

  return (
    <div className="space-y-6">
      <PageHeader title="Decisions" description="What was decided, by whom, and whether it has been carried out." />
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Implementation" className="h-9 w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All decisions</option>{Object.entries(implLabel).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Select aria-label="Project" className="h-9 w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      {list.data?.length ? (
        <ul className="space-y-3">
          {list.data.map((d) => (
            <li key={d.id} className="rounded-lg border border-rule bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold text-ink">{d.title}</h2>
                  {progress.data?.[d.id] && (
                    <div className="mb-1 flex items-center gap-2 text-xs text-slate">
                      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-paper"><span className="block h-full rounded-full bg-ok" style={{ width: `${(progress.data[d.id].completed / progress.data[d.id].total) * 100}%` }} /></span>
                      {progress.data[d.id].completed} of {progress.data[d.id].total} linked commitments done
                    </div>
                  )}
                  <p className="text-[13px] text-mist">{d.projectName} · decided {fmtDate(d.decisionDate)}{d.meetingTitle && <> in <Link to={`/meetings/${d.meetingId}`} className="text-slate hover:text-signal">{d.meetingTitle}</Link></>}{d.ownerName && ` · owner ${d.ownerName}`}</p>
                </div>
                {canEdit ? (
                  <Select aria-label={`Implementation of ${d.title}`} className="h-8 w-44 text-[13px]" value={d.implementationStatus}
                    onChange={(e) => update.mutate({ id: d.id, implementationStatus: e.target.value })}>
                    {Object.entries(implLabel).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </Select>
                ) : <Badge tone={implLabel[d.implementationStatus].tone}>{implLabel[d.implementationStatus].label}</Badge>}
              </div>
              {d.evidenceText && (
                <blockquote className="mt-3 flex gap-2 border-l-2 border-signal pl-3"><Quote className="mt-1 size-3.5 shrink-0 text-signal" />
                  <span><span className="font-serif text-[15px] italic text-ink">{d.evidenceText}</span><span className="block text-xs text-mist">{d.documentName}, line {d.lineNumber}</span></span></blockquote>
              )}
              <LinkedWork decision={d} canLink={canLink} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={Gavel} title={status || projectId ? 'No decisions match' : 'No decisions recorded'}>
          Decisions appear here when a reviewer confirms one from a meeting. They're kept separate from commitments, so you can see which ones still have no work attached.
        </EmptyState>
      )}
    </div>
  )
}
