import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, FileText, NotebookPen, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, Field, Input, Textarea } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api, ApiError } from '@/lib/api'
import { fmtBytes, fmtDateTime } from '@/lib/format'
import { useMembers } from '@/features/settings/useOrgData'
import { useDocument, useExtractedItems, useMeeting, useOrgBase, useWorkspaceMutation, SOURCE_LABEL, type ItemType, type Participant } from '@/features/workspace/api'
import { ProcessingPanel } from '@/features/extraction/ProcessingPanel'
import { ExtractedItemCard } from '@/features/extraction/ExtractedItemCard'
import { itemMeta, typeOrder } from '@/features/extraction/itemMeta'
import { MeetingStatusBadge } from '@/features/projects/status'
import { cn } from '@/lib/utils'
import { ParticipantPicker } from './ParticipantPicker'
import { TranscriptView } from './TranscriptView'
import { UploadZone } from './UploadZone'

function NotesDialog({ open, onOpenChange, meetingId }: { open: boolean; onOpenChange: (o: boolean) => void; meetingId: string }) {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useWorkspaceMutation<void>((base) => api(`${base}/meetings/${meetingId}/notes`, { method: 'POST', json: { title: title || undefined, content } }), ['meeting', 'meetings'])
  useEffect(() => { if (open) { setTitle(''); setContent(''); setError(null) } }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title="Add typed notes" description="Paste or type what was said. Put each speaker on a new line as “Name: what they said” for best results."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button disabled={content.trim().length < 20 || save.isPending} onClick={async () => {
          setError(null)
          try { await save.mutateAsync(); onOpenChange(false) } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not save notes.') }
        }}>{save.isPending ? 'Saving…' : 'Add notes'}</Button></>}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Title" hint="Optional">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Notes from the call" />}</Field>
        <Field label="Notes" hint={`${content.trim().length.toLocaleString()} characters · at least 20`}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={10} value={content} onChange={(e) => setContent(e.target.value)} className="font-mono text-[13px]"
            placeholder={'Om: I will complete the backend authentication API by Friday.\nSaniya: I will integrate the frontend once the API is available.'} />}
        </Field>
      </div>
    </Dialog>
  )
}

export function MeetingDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { activeOrg } = useAuth()
  const { orgId } = useOrgBase()
  const canEdit = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const meeting = useMeeting(id)
  const members = useMembers(orgId)
  const [docId, setDocId] = useState<string>()
  const doc = useDocument(docId)
  const [notesOpen, setNotesOpen] = useState(false)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [dirty, setDirty] = useState(false)
  const [confirm, setConfirm] = useState<'meeting' | string | null>(null)
  const [focus, setFocus] = useState<{ itemId: string; line: number | null } | null>(null)
  // Links such as /meetings/:id?doc=…&line=12 (from assistant search results) open that document at that line.
  const [search] = useSearchParams()
  useEffect(() => {
    const d = search.get('doc'); const l = Number(search.get('line'))
    if (d) setDocId(d)
    if (l > 0) setFocus({ itemId: `link-${l}`, line: l })
  }, [search])
  const [typeFilter, setTypeFilter] = useState<ItemType | 'ALL'>('ALL')
  const saveParticipants = useWorkspaceMutation<Participant[]>((base, list) => api(`${base}/meetings/${id}/participants`, { method: 'PUT', json: { participants: list.map(({ memberId, displayName }) => ({ memberId, displayName })) } }), ['meeting', 'meetings'])
  const removeDoc = useWorkspaceMutation<string>((base, d) => api(`${base}/documents/${d}`, { method: 'DELETE' }), ['meeting', 'meetings'])
  const removeMeeting = useWorkspaceMutation<void>((base) => api(`${base}/meetings/${id}`, { method: 'DELETE' }), ['meetings', 'projects'])

  const m = meeting.data
  const items = useExtractedItems(id, !!m && ['PROCESSED', 'PROCESSING', 'UPLOADED', 'PROCESSING_FAILED'].includes(m.status))
  const visibleItems = (items.data ?? []).filter((i) => typeFilter === 'ALL' || i.type === typeFilter)
  const docItemLines = (items.data ?? []).filter((i) => i.documentId === docId && i.lineNumber).map((i) => i.lineNumber!)
  useEffect(() => { if (m && !dirty) setParticipants(m.participants) }, [m, dirty])
  useEffect(() => { if (m?.documents.length && !m.documents.some((d) => d.id === docId)) setDocId(m.documents[0].id) }, [m, docId])

  if (meeting.isError) return <Alert>{(meeting.error as Error).message} <Link to="/meetings" className="underline">Back to meetings</Link></Alert>
  if (!m) return <div className="h-40 animate-pulse rounded-lg bg-surface" />

  return (
    <div className="space-y-6">
      <Link to="/meetings" className="inline-flex items-center gap-1.5 text-[13px] text-slate hover:text-ink"><ArrowLeft className="size-3.5" /> Meetings</Link>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-3"><h1 className="text-[22px] font-semibold tracking-[-0.01em]">{m.title}</h1><MeetingStatusBadge status={m.status} /></div>
          <p className="mt-1 text-slate">
            <Link to={`/projects/${m.project.id}`} className="font-medium text-ink hover:text-signal">{m.project.name}</Link>
            {' · '}{fmtDateTime(m.meetingDate, m.timezone)}{' · '}added by {m.createdByName}
          </p>
        </div>
        {canEdit && (confirm === 'meeting'
          ? <div className="flex gap-2"><Button variant="secondary" onClick={() => setConfirm(null)}>Keep</Button><Button variant="secondary" className="text-danger" onClick={async () => { await removeMeeting.mutateAsync(); navigate('/meetings') }}>Delete meeting</Button></div>
          : <Button variant="ghost" size="icon" aria-label="Delete meeting" onClick={() => setConfirm('meeting')}><Trash2 /></Button>)}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          {!!items.data?.length && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">What WorkTrace found <span className="font-normal text-mist">· {items.data.filter((i) => i.reviewStatus === 'PENDING').length} of {items.data.length} still to review</span></h2>
                {canEdit && items.data.some((i) => i.reviewStatus === 'PENDING') && <Button asChild size="sm"><Link to={`/review?meetingId=${m.id}`}>Review these</Link></Button>}
                <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by type">
                  {(['ALL', ...typeOrder.filter((t) => items.data!.some((i) => i.type === t))] as const).map((t) => (
                    <button key={t} type="button" onClick={() => setTypeFilter(t)} aria-pressed={typeFilter === t}
                      className={cn('rounded-md px-2 py-1 text-xs transition-colors', typeFilter === t ? 'bg-ink text-on-ink' : 'text-slate hover:bg-paper')}>
                      {t === 'ALL' ? 'All' : itemMeta[t].plural} <span className="opacity-70">{t === 'ALL' ? items.data!.length : items.data!.filter((i) => i.type === t).length}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                {visibleItems.map((it) => (
                  <ExtractedItemCard key={it.id} item={it} active={focus?.itemId === it.id}
                    onShowInTranscript={() => { setDocId(it.documentId); setFocus({ itemId: it.id, line: it.lineNumber }) }} />
                ))}
              </div>
            </section>
          )}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Transcript and notes</h2>
              {canEdit && <Button size="sm" variant="secondary" onClick={() => setNotesOpen(true)}><NotebookPen /> Add typed notes</Button>}
            </div>
            {m.documents.length > 0 && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Documents">
                {m.documents.map((d) => (
                  <div key={d.id} className={cn('group flex items-center rounded-md border text-[13px] transition-colors', d.id === docId ? 'border-signal bg-signal-wash' : 'border-rule bg-surface hover:border-rule-strong')}>
                    <button role="tab" aria-selected={d.id === docId} onClick={() => setDocId(d.id)} className="flex items-center gap-2 py-1.5 pl-2.5 pr-2">
                      {d.kind === 'TYPED_NOTES' ? <NotebookPen className="size-3.5 text-mist" /> : <FileText className="size-3.5 text-mist" />}
                      <span className="max-w-[220px] truncate text-ink">{d.originalFilename}</span>
                      <span className="text-xs text-mist">{d.kind === 'TYPED_NOTES' ? `${d.lineCount} lines` : fmtBytes(d.sizeBytes)}</span>
                      {d.sourceFormat && <span className="rounded bg-paper px-1.5 py-0.5 text-[11px] text-slate" title="Converted to one line per speaker turn">From {SOURCE_LABEL[d.sourceFormat]}</span>}
                    </button>
                    {canEdit && (confirm === d.id
                      ? <button className="px-2 text-xs font-medium text-danger" onClick={() => { removeDoc.mutate(d.id); setConfirm(null) }}>Remove?</button>
                      : <button aria-label={`Remove ${d.originalFilename}`} onClick={() => setConfirm(d.id)} className="px-1.5 text-mist opacity-0 transition-opacity hover:text-danger group-hover:opacity-100 focus:opacity-100"><Trash2 className="size-3.5" /></button>)}
                  </div>
                ))}
              </div>
            )}
            {docId && doc.data && (
              <div className="space-y-2">
                <p className="text-xs text-mist">
                  {doc.data.lineCount.toLocaleString()} lines · {doc.data.charCount.toLocaleString()} characters
                  {doc.data.speakers.length > 0 && <> · speakers: {doc.data.speakers.join(', ')}</>}
                </p>
                <TranscriptView text={doc.data.textContent} speakers={doc.data.speakers} highlightLines={docItemLines} focusLine={focus?.line} />
              </div>
            )}
            {canEdit && <UploadZone meetingId={m.id} />}
            {!canEdit && m.documents.length === 0 && <p className="text-[13px] text-mist">No transcript has been added yet.</p>}
          </section>
        </div>

        <aside className="space-y-4">
          <section className="rounded-lg border border-rule bg-surface p-4">
            <h2 className="mb-1 text-sm font-semibold">Participants</h2>
            <p className="mb-3 text-[12.5px] text-mist">Blue names are linked to members, so their commitments can be assigned to them.</p>
            {canEdit ? (
              <>
                <ParticipantPicker value={participants} members={members.data ?? []} suggestions={m.suggestedParticipants}
                  onChange={(v) => { setParticipants(v); setDirty(true) }} />
                {dirty && (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" disabled={saveParticipants.isPending} onClick={async () => { await saveParticipants.mutateAsync(participants); setDirty(false) }}>Save participants</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setParticipants(m.participants); setDirty(false) }}>Undo</Button>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-wrap gap-1.5">{m.participants.length ? m.participants.map((p) => <Badge key={p.displayName} tone={p.memberId ? 'signal' : 'neutral'}>{p.displayName}</Badge>) : <span className="text-[13px] text-mist">None listed</span>}</div>
            )}
          </section>

          <ProcessingPanel meetingId={m.id} hasDocuments={m.documents.length > 0} canProcess={canEdit} />
        </aside>
      </div>
      <NotesDialog open={notesOpen} onOpenChange={setNotesOpen} meetingId={m.id} />
    </div>
  )
}
