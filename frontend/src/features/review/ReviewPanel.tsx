import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Check, CircleHelp, ExternalLink, GitMerge, RotateCcw, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { api, ApiError } from '@/lib/api'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useMembers } from '@/features/settings/useOrgData'
import { useOrgBase, useProjects } from '@/features/workspace/api'
import { useReviewItem, type ReviewItem } from '@/features/workspace/work'
import { confidenceLabel, itemMeta } from '@/features/extraction/itemMeta'
import { Kbd } from '@/app/CommandPalette'

const actionLabel: Record<string, string> = { CONFIRMED: 'confirmed', REJECTED: 'rejected', MARKED_AMBIGUOUS: 'marked ambiguous', MERGED: 'merged', REOPENED: 'reopened', ACKNOWLEDGED: 'acknowledged' }

/** Highlights the evidence inside its transcript line. */
function EvidenceLine({ text, evidence }: { text: string; evidence: string }) {
  const at = text.toLowerCase().indexOf(evidence.toLowerCase().slice(0, 40))
  if (at < 0) return <>{text}</>
  const end = Math.min(text.length, at + evidence.length)
  return <>{text.slice(0, at)}<mark className="rounded-[2px] bg-signal-wash px-0.5 text-ink underline decoration-signal decoration-[1.5px] underline-offset-4">{text.slice(at, end)}</mark>{text.slice(end)}</>
}

export function ReviewPanel({ itemId, siblings, onDone }: { itemId: string; siblings: ReviewItem[]; onDone: (message: string) => void }) {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const detail = useReviewItem(itemId)
  const members = useMembers(orgId)
  const projects = useProjects({ status: 'ACTIVE' })
  const it = detail.data
  const meta = it ? itemMeta[it.type] : null
  const isCommitment = !!it && it.type.endsWith('COMMITMENT')
  const isRecordless = it?.type === 'BLOCKER' || it?.type === 'DEPENDENCY'
  const open = it && (it.reviewStatus === 'PENDING' || it.reviewStatus === 'AMBIGUOUS')

  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState('')
  const [deadline, setDeadline] = useState('')
  const [priority, setPriority] = useState('MEDIUM')
  const [condition, setCondition] = useState('')
  const [projectId, setProjectId] = useState('')
  const [mode, setMode] = useState<'none' | 'reject' | 'ambiguous' | 'merge'>('none')
  const [note, setNote] = useState('')
  const [mergeTarget, setMergeTarget] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  // Prefill from the suggestion. If the AI named someone but didn't link them, try an exact name match.
  const guessedOwner = useMemo(() => {
    if (!it) return ''
    if (it.ownerMemberId) return it.ownerMemberId
    const n = it.ownerText?.toLowerCase()
    const m = n ? members.data?.find((x) => x.displayName.toLowerCase() === n) : undefined
    return m?.id ?? ''
  }, [it, members.data])
  useEffect(() => {
    if (!it) return
    setTitle(it.description); setOwner(guessedOwner); setDeadline(it.deadlineResolved ?? ''); setPriority('MEDIUM')
    setCondition(it.condition ?? ''); setProjectId(it.projectId); setMode('none'); setNote(''); setMergeTarget(''); setError(null)
  }, [it, guessedOwner])

  const refresh = async () => {
    await Promise.all(['review', 'review-item', 'review-count', 'extracted', 'commitments', 'commitments-summary', 'decisions'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  }
  async function act(path: string, body: object, message: string) {
    setBusy(true); setError(null)
    try { await api(`${base}/review/${itemId}/${path}`, { method: 'POST', json: body }); await refresh(); onDone(message) }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') }
    finally { setBusy(false) }
  }
  const confirm = () => act('confirm', {
    title, ownerMemberId: owner || null, deadline: isCommitment ? deadline || null : undefined, priority: isCommitment ? priority : undefined,
    condition: it?.type === 'CONDITIONAL_COMMITMENT' ? condition || null : undefined, projectId,
  }, isRecordless ? 'Acknowledged' : isCommitment ? 'Commitment created' : 'Decision recorded')

  // Keyboard review: C confirm, R reject, A ambiguous, M merge (when not typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (!open || busy || e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return
      const k = e.key.toLowerCase()
      if (k === 'c' && mode === 'none') { e.preventDefault(); void confirm() }
      if (k === 'r') { e.preventDefault(); setMode('reject') }
      if (k === 'a') { e.preventDefault(); setMode('ambiguous') }
      if (k === 'm') { e.preventDefault(); setMode('merge') }
      if (k === 'e') { e.preventDefault(); titleRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (detail.isPending || !it || !meta) return <div className="h-96 animate-pulse rounded-lg border border-rule bg-surface" />
  const Icon = meta.icon
  const mergeOptions = siblings.filter((s) => s.id !== it.id && s.meetingId === it.meetingId)
  const ownerMissing = isCommitment && !owner

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-rule bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-rule px-5 py-3 text-[13px]">
          <Badge tone={meta.tone}><Icon className="size-3" />{meta.label}</Badge>
          <span className="text-mist">{confidenceLabel(it.confidence)} confidence · {Math.round(it.confidence * 100)}%</span>
          <span className="ml-auto truncate text-slate">
            <Link to={`/meetings/${it.meetingId}`} className="font-medium text-ink hover:text-signal">{it.meetingTitle}</Link> · {it.projectName} · {fmtDate(it.meetingDate)}
          </span>
        </div>

        {/* Evidence in context */}
        <figure className="px-5 py-4">
          <figcaption className="mb-2 flex items-center justify-between text-xs text-mist">
            <span>From {it.documentName}, line {it.lineNumber}</span>
            <Link to={`/meetings/${it.meetingId}`} className="flex items-center gap-1 hover:text-signal">Open meeting <ExternalLink className="size-3" /></Link>
          </figcaption>
          <ol className="rounded-md border border-rule bg-paper/50 py-1.5 text-[13.5px] leading-relaxed">
            {it.context.map((l) => (
              <li key={l.number} className={cn('grid grid-cols-[2.5rem_1fr] gap-2 border-l-2 px-2', l.number === it.lineNumber ? 'border-signal bg-surface' : 'border-transparent text-mist')}>
                <span className="text-right text-xs tabular-nums text-mist">{l.number}</span>
                <span className={l.number === it.lineNumber ? 'font-serif text-[15px] text-ink' : ''}>
                  {l.number === it.lineNumber ? <EvidenceLine text={l.text} evidence={it.evidenceText} /> : l.text || ' '}
                </span>
              </li>
            ))}
          </ol>
        </figure>
      </div>

      {open ? (
        <div className="rounded-lg border border-rule bg-surface px-5 py-4">
          <h3 className="mb-3 text-sm font-semibold">{isRecordless ? 'Acknowledge this ' + meta.label.toLowerCase() : isCommitment ? 'Confirm as a commitment' : 'Record this decision'}</h3>
          {it.reviewStatus === 'AMBIGUOUS' && it.reviewNote && <div className="mb-3"><Alert tone="warn">Marked ambiguous: {it.reviewNote}</Alert></div>}
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="space-y-3.5">
            <Field label={isCommitment ? 'What will be delivered' : 'Title'}>
              {(id) => <Input id={id} ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} />}
            </Field>
            {!isRecordless && (
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field label={isCommitment ? 'Owner' : 'Decision owner (optional)'} error={ownerMissing ? undefined : undefined}
                  hint={it.ownerText && !it.ownerMemberId ? `Transcript says “${it.ownerText}”${guessedOwner ? '' : ', not matched to a member'}` : !it.ownerText ? 'No owner was stated in the meeting' : undefined}>
                  {(id, d) => (
                    <Select id={id} aria-describedby={d} value={owner} invalid={ownerMissing} onChange={(e) => setOwner(e.target.value)}>
                      <option value="">{isCommitment ? 'Choose an owner…' : 'None'}</option>
                      {members.data?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Project">
                  {(id) => <Select id={id} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {!projects.data?.some((p) => p.id === it.projectId) && <option value={it.projectId}>{it.projectName}</option>}
                    {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>}
                </Field>
                {isCommitment && (
                  <>
                    <Field label="Deadline" hint={it.deadlineExpression ? <>Said “{it.deadlineExpression}”{it.deadlineResolved ? ` → ${fmtDate(it.deadlineResolved, { weekday: 'short', day: 'numeric', month: 'short' })}` : ', date not worked out'}{it.deadlineConfidence !== null && it.deadlineConfidence < 0.7 ? ' (uncertain, please check)' : ''}</> : 'No deadline was stated'}>
                      {(id, d) => <Input id={id} aria-describedby={d} type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />}
                    </Field>
                    <Field label="Priority">
                      {(id) => <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value)}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option></Select>}
                    </Field>
                  </>
                )}
              </div>
            )}
            {it.type === 'CONDITIONAL_COMMITMENT' && <Field label="Condition">{(id) => <Input id={id} value={condition} onChange={(e) => setCondition(e.target.value)} />}</Field>}
            {isRecordless && it.dependsOnText && <p className="text-[13px] text-slate">Waiting on: <span className="text-ink">{it.dependsOnText}</span>. Linking it to the affected commitments comes with dependency tracking.</p>}
          </div>

          {mode === 'none' ? (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button onClick={confirm} disabled={busy || title.trim().length < 3 || ownerMissing}><Check /> {isRecordless ? 'Acknowledge' : 'Confirm'} <Kbd>C</Kbd></Button>
              <Button variant="secondary" onClick={() => setMode('ambiguous')} disabled={busy}><CircleHelp /> Ambiguous <Kbd>A</Kbd></Button>
              <Button variant="secondary" onClick={() => setMode('reject')} disabled={busy}><X /> Reject <Kbd>R</Kbd></Button>
              {mergeOptions.length > 0 && <Button variant="ghost" onClick={() => setMode('merge')} disabled={busy}><GitMerge /> Duplicate of… <Kbd>M</Kbd></Button>}
              {ownerMissing && <span className="text-xs text-warn">Choose an owner to confirm.</span>}
            </div>
          ) : (
            <div className="mt-5 space-y-2 rounded-md border border-rule bg-paper/50 p-3">
              {mode === 'merge' ? (
                <Field label="This is a duplicate of">
                  {(id) => <Select id={id} value={mergeTarget} autoFocus onChange={(e) => setMergeTarget(e.target.value)}>
                    <option value="">Choose a suggestion from this meeting…</option>
                    {mergeOptions.map((s) => <option key={s.id} value={s.id}>{s.description} (line {s.lineNumber})</option>)}
                  </Select>}
                </Field>
              ) : (
                <Field label={mode === 'reject' ? 'Why is this wrong? (optional)' : 'What is unclear?'}>
                  {(id) => <Textarea id={id} rows={2} autoFocus value={note} onChange={(e) => setNote(e.target.value)}
                    placeholder={mode === 'reject' ? 'e.g. Not a commitment, just discussion' : 'e.g. Two people could own this; check with Neha'} />}
                </Field>
              )}
              <div className="flex gap-2">
                {mode === 'reject' && <Button size="sm" variant="secondary" className="text-danger" disabled={busy} onClick={() => act('reject', { note: note || undefined }, 'Rejected')}>Reject suggestion</Button>}
                {mode === 'ambiguous' && <Button size="sm" variant="secondary" disabled={busy || note.trim().length < 3} onClick={() => act('ambiguous', { note }, 'Marked ambiguous')}>Mark ambiguous</Button>}
                {mode === 'merge' && <Button size="sm" variant="secondary" disabled={busy || !mergeTarget} onClick={() => act('merge', { targetItemId: mergeTarget }, 'Merged as duplicate')}>Merge</Button>}
                <Button size="sm" variant="ghost" onClick={() => setMode('none')}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-rule bg-surface px-5 py-4 text-[13.5px]">
          <p className="text-ink">This suggestion was <span className="font-medium">{it.reviewStatus.toLowerCase()}</span>{it.reviewedAt && ` on ${fmtDate(it.reviewedAt)}`}.</p>
          {it.reviewNote && <p className="mt-1 text-slate">Note: {it.reviewNote}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {it.commitmentId && <Button asChild size="sm"><Link to={`/commitments/${it.commitmentId}`}>Open commitment <ArrowRight /></Link></Button>}
            {it.decisionId && <Button asChild size="sm"><Link to="/decisions">Open decisions <ArrowRight /></Link></Button>}
            {it.reviewStatus !== 'CONFIRMED' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act('reopen', {}, 'Reopened')}><RotateCcw /> Reopen</Button>}
          </div>
        </div>
      )}

      {it.history.length > 0 && (
        <section className="px-1">
          <h3 className="mb-2 text-xs font-medium text-mist">Review history</h3>
          <ol className="space-y-1.5 text-[13px]">
            {it.history.map((h) => (
              <li key={h.id} className="text-slate">
                <span className="text-ink">{h.actorName}</span> {actionLabel[h.action] ?? h.action.toLowerCase()} · {fmtDateTime(h.createdAt)}
                {Object.keys(h.changes).length > 0 && <span className="block text-xs text-mist">Changed {Object.keys(h.changes).join(', ')} from the AI suggestion</span>}
                {h.note && <span className="block text-xs text-mist">“{h.note}”</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
