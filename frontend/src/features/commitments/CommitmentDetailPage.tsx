import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, CalendarClock, FolderKanban, Link2, MessageSquare, NotebookPen, Quote, Sparkles, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api, ApiError } from '@/lib/api'
import { fmtDate, fmtDateTime, initials } from '@/lib/format'
import { useMembers } from '@/features/settings/useOrgData'
import { useOrgBase, useWorkspaceMutation } from '@/features/workspace/api'
import { useCommitment, type CommitmentStatus } from '@/features/workspace/work'
import { DeadlineText, PriorityText, StatusBadge, priorityMeta, statusMeta } from './meta'
import { CommitmentLinks } from './CommitmentLinks'

type Event = { at: string; who: string; text: string; detail?: string | null }
const fieldLabel: Record<string, string> = { owner: 'owner', deadline: 'deadline', priority: 'priority', title: 'title', description: 'details' }

export function CommitmentDetailPage() {
  const { id = '' } = useParams()
  const { activeOrg, me } = useAuth()
  const { orgId } = useOrgBase()
  const c = useCommitment(id)
  const members = useMembers(orgId)
  const memberName = (mid: string | null) => members.data?.find((m) => m.id === mid)?.displayName ?? 'someone'
  const d = c.data
  const isLead = atLeast(activeOrg?.role, 'TEAM_LEAD')
  // Status and evidence belong to the owner (and their leads); teammates can read and comment.
  const myMemberId = members.data?.find((m) => m.userId === me?.id)?.id
  const canUpdate = isLead || (!!d && !!myMemberId && d.ownerMemberId === myMemberId)
  const [target, setTarget] = useState<CommitmentStatus | ''>('')
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [evidence, setEvidence] = useState<{ kind: 'LINK' | 'NOTE'; url: string; note: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A status or date change also changes the risk label and how linked work looks.
  const refreshKeys = ['commitment', 'commitments', 'commitments-summary', 'links', 'risks', 'graph']
  const status = useWorkspaceMutation<{ to: string; reason?: string }>((base, v) => api(`${base}/commitments/${id}/status`, { method: 'POST', json: v }), refreshKeys)
  const update = useWorkspaceMutation<object>((base, v) => api(`${base}/commitments/${id}`, { method: 'PATCH', json: { ...v, version: d?.version } }), refreshKeys)
  const addComment = useWorkspaceMutation<string>((base, body) => api(`${base}/commitments/${id}/comments`, { method: 'POST', json: { body } }), refreshKeys)
  const addEvidence = useWorkspaceMutation<object>((base, v) => api(`${base}/commitments/${id}/evidence`, { method: 'POST', json: v }), refreshKeys)
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); return true } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.'); return false } }

  const timeline = useMemo<Event[]>(() => {
    if (!d) return []
    const ev: Event[] = []
    for (const h of d.history) ev.push({ at: h.createdAt, who: h.actorName, text: h.fromStatus ? `moved it from ${statusMeta[h.fromStatus].label.toLowerCase()} to ${statusMeta[h.toStatus].label.toLowerCase()}` : d.verificationState === 'MANUAL' ? 'created it' : 'confirmed it from the meeting', detail: h.reason })
    for (const ch of d.changes) {
      const val = (v: string | null) => (v == null ? 'none' : ch.field === 'owner' ? memberName(v) : ch.field === 'deadline' ? fmtDate(v) : ch.field === 'priority' ? priorityMeta[v as keyof typeof priorityMeta]?.label ?? v : v)
      ev.push({ at: ch.createdAt, who: ch.actorName, text: `changed the ${fieldLabel[ch.field] ?? ch.field} from ${val(ch.oldValue)} to ${val(ch.newValue)}` })
    }
    for (const cm of d.comments) ev.push({ at: cm.createdAt, who: cm.authorName, text: 'commented', detail: cm.body })
    return ev.sort((a, b) => a.at.localeCompare(b.at))
  }, [d, members.data]) // eslint-disable-line react-hooks/exhaustive-deps

  if (c.isError) return <Alert>{(c.error as Error).message} <Link to="/commitments" className="underline">Back</Link></Alert>
  if (!d) return <div className="h-60 animate-pulse rounded-lg bg-surface" />
  const needsReason = target === 'BLOCKED' || target === 'CANCELLED' || d.status === 'COMPLETED' || d.status === 'CANCELLED'
  const source = d.evidence.find((e) => e.kind === 'SOURCE_QUOTE')

  return (
    <div className="space-y-6">
      <Link to="/commitments" className="inline-flex items-center gap-1.5 text-[13px] text-slate hover:text-ink"><ArrowLeft className="size-3.5" /> Commitments</Link>
      <header className="space-y-3 border-b border-rule pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={d.status} />
          {d.verificationState === 'CONFIRMED_FROM_AI'
            ? <span className="flex items-center gap-1 text-xs text-slate"><Sparkles className="size-3.5 text-signal" />From a meeting, confirmed by a reviewer</span>
            : <span className="flex items-center gap-1 text-xs text-slate"><NotebookPen className="size-3.5 text-mist" />Added by hand</span>}
        </div>
        <h1 className="max-w-[60ch] text-[24px] font-semibold leading-tight tracking-[-0.01em]">{d.title}</h1>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-[13.5px]">
          <div className="flex items-center gap-1.5"><UserRound className="size-4 text-mist" /><dt className="sr-only">Owner</dt><dd>{d.ownerName ?? 'Unassigned'}</dd></div>
          <div className="flex items-center gap-1.5"><CalendarClock className="size-4 text-mist" /><dt className="sr-only">Deadline</dt><dd><DeadlineText deadline={d.deadline} status={d.status} />{d.deadlineChanges > 0 && <span className="ml-1 text-xs text-warn">moved {d.deadlineChanges}×</span>}</dd></div>
          <div className="flex items-center gap-1.5"><FolderKanban className="size-4 text-mist" /><dt className="sr-only">Project</dt><dd><Link to={`/projects/${d.projectId}`} className="hover:text-signal">{d.projectName}</Link></dd></div>
          <div><dt className="sr-only">Priority</dt><dd><PriorityText p={d.priority} /> priority</dd></div>
        </dl>
        {d.condition && <p className="text-[13.5px] text-slate">Condition: <span className="text-ink">{d.condition}</span></p>}
      </header>

      {error && <Alert>{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {source && (
            <section>
              <h2 className="mb-2 text-sm font-semibold">Where this was agreed</h2>
              <figure className="rounded-lg border border-rule bg-surface p-4">
                <blockquote className="flex gap-2 border-l-2 border-signal pl-3"><Quote className="mt-1 size-3.5 shrink-0 text-signal" /><span className="font-serif text-[17px] italic leading-relaxed text-ink">{source.quote}</span></blockquote>
                <figcaption className="mt-2 text-xs text-mist">
                  {d.meetingId ? <Link to={`/meetings/${d.meetingId}`} className="text-slate hover:text-signal">{d.meetingTitle}</Link> : 'Meeting removed'} · {source.documentName}, line {source.lineNumber}
                  {d.deadlineExpression && <> · deadline said as “{d.deadlineExpression}”</>}
                </figcaption>
              </figure>
            </section>
          )}

          <CommitmentLinks id={d.id} />

          <section>
            <h2 className="mb-3 text-sm font-semibold">Activity</h2>
            <ol className="relative space-y-4 border-l border-rule pl-5">
              {timeline.map((e, i) => (
                <li key={i} className="relative">
                  <span className="absolute -left-[29px] grid size-[18px] place-items-center rounded-full bg-paper text-[9px] font-semibold text-slate ring-1 ring-rule">{initials(e.who)}</span>
                  <p className="text-[13.5px] text-slate"><span className="font-medium text-ink">{e.who}</span> {e.text} <span className="text-xs text-mist">· {fmtDateTime(e.at)}</span></p>
                  {e.detail && <p className="mt-1 whitespace-pre-wrap rounded-md bg-surface px-3 py-2 text-[13.5px] text-ink ring-1 ring-rule">{e.detail}</p>}
                </li>
              ))}
            </ol>
            {atLeast(activeOrg?.role, 'EMPLOYEE') && (
              <form className="mt-4 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (comment.trim() && await run(() => addComment.mutateAsync(comment.trim()))) setComment('') }}>
                <Textarea rows={2} aria-label="Add a comment" placeholder="Add an update or a question…" value={comment} onChange={(e) => setComment(e.target.value)} className="min-h-0" />
                <Button type="submit" disabled={!comment.trim() || addComment.isPending}><MessageSquare /> Post</Button>
              </form>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          {d.allowedTransitions.length > 0 && canUpdate && (
            <section className="rounded-lg border border-rule bg-surface p-4">
              <h2 className="mb-3 text-sm font-semibold">Update status</h2>
              <div className="flex flex-wrap gap-2">
                {d.allowedTransitions.map((t) => (
                  <Button key={t} size="sm" variant={target === t ? 'primary' : 'secondary'} onClick={() => { setTarget(t); setReason('') }}>
                    {d.status === 'COMPLETED' && t === 'IN_PROGRESS' ? 'Reopen' : d.status === 'CANCELLED' && t === 'CONFIRMED' ? 'Restore' : statusMeta[t].verb}
                  </Button>
                ))}
              </div>
              {target && (
                <div className="mt-3 space-y-2">
                  {needsReason && <Field label={target === 'BLOCKED' ? 'What is blocking it?' : 'Reason'}>{(fid) => <Textarea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}</Field>}
                  <div className="flex gap-2">
                    <Button size="sm" disabled={status.isPending || (needsReason && !reason.trim())} onClick={async () => { if (await run(() => status.mutateAsync({ to: target, reason: reason.trim() || undefined }))) setTarget('') }}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTarget('')}>Cancel</Button>
                  </div>
                </div>
              )}
              <p className="mt-3 text-xs text-mist">The owner or a team lead can update the status.</p>
            </section>
          )}

          {isLead && (
            <section className="rounded-lg border border-rule bg-surface p-4">
              <h2 className="mb-3 text-sm font-semibold">Details</h2>
              <div className="space-y-3">
                <Field label="Owner">{(fid) => <Select id={fid} value={d.ownerMemberId ?? ''} onChange={(e) => run(() => update.mutateAsync({ ownerMemberId: e.target.value || null }))}>
                  <option value="">Unassigned</option>{members.data?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</Select>}</Field>
                <Field label="Deadline" hint="Changes are logged and counted.">{(fid, h) => <Input id={fid} aria-describedby={h} type="date" defaultValue={d.deadline ?? ''} key={d.deadline}
                  onBlur={(e) => { if ((e.target.value || null) !== d.deadline) void run(() => update.mutateAsync({ deadline: e.target.value || null })) }} />}</Field>
                <Field label="Priority">{(fid) => <Select id={fid} value={d.priority} onChange={(e) => run(() => update.mutateAsync({ priority: e.target.value }))}>
                  <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option></Select>}</Field>
              </div>
            </section>
          )}

          <section className="rounded-lg border border-rule bg-surface p-4">
            <h2 className="mb-2 text-sm font-semibold">Supporting evidence</h2>
            <ul className="space-y-2 text-[13px]">
              {d.evidence.filter((e) => e.kind !== 'SOURCE_QUOTE').map((e) => (
                <li key={e.id} className="rounded-md bg-paper/60 px-3 py-2">
                  {e.kind === 'LINK' && e.url && <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 break-all text-signal hover:underline"><Link2 className="size-3.5 shrink-0" />{e.url}</a>}
                  {e.note && <p className="text-ink">{e.note}</p>}
                  <p className="text-xs text-mist">{e.addedByName} · {fmtDate(e.createdAt)}</p>
                </li>
              ))}
              {!d.evidence.some((e) => e.kind !== 'SOURCE_QUOTE') && <li className="text-mist">Attach a link or note showing progress, such as a pull request or a document.</li>}
            </ul>
            {evidence ? (
              <div className="mt-3 space-y-2">
                {evidence.kind === 'LINK' && <Input aria-label="Link" placeholder="https://" value={evidence.url} onChange={(e) => setEvidence({ ...evidence, url: e.target.value })} autoFocus />}
                <Textarea aria-label="Note" rows={2} placeholder={evidence.kind === 'LINK' ? 'What is this? (optional)' : 'Note'} value={evidence.note} onChange={(e) => setEvidence({ ...evidence, note: e.target.value })} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={async () => { if (await run(() => addEvidence.mutateAsync({ kind: evidence.kind, url: evidence.url || undefined, note: evidence.note || undefined }))) setEvidence(null) }}>Attach</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEvidence(null)}>Cancel</Button>
                </div>
              </div>
            ) : canUpdate && (
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEvidence({ kind: 'LINK', url: '', note: '' })}><Link2 /> Add link</Button>
                <Button size="sm" variant="secondary" onClick={() => setEvidence({ kind: 'NOTE', url: '', note: '' })}><NotebookPen /> Add note</Button>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
