import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, CalendarClock, FileText, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/form'
import { EmptyState } from '@/components/common/EmptyState'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { api } from '@/lib/api'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { useMeetings, useProject, useWorkspaceMutation } from '@/features/workspace/api'
import { NewMeetingDialog } from '@/features/meetings/NewMeetingDialog'
import { MeetingStatusBadge, ProjectStatusBadge } from './status'
import { ProjectFormDialog } from './ProjectForm'
import { ProjectMembers } from './ProjectMembers'

export function ProjectDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { activeOrg } = useAuth()
  const canManage = atLeast(activeOrg?.role, 'MANAGER')
  const canMeet = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const project = useProject(id)
  const meetings = useMeetings({ projectId: id })
  const [editing, setEditing] = useState(false)
  const [newMeeting, setNewMeeting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const remove = useWorkspaceMutation<void>((base) => api(`${base}/projects/${id}`, { method: 'DELETE' }), ['projects'])

  if (project.isError) return <Alert>{(project.error as Error).message} <Link to="/projects" className="underline">Back to projects</Link></Alert>
  const p = project.data

  return (
    <div className="space-y-6">
      <Link to="/projects" className="inline-flex items-center gap-1.5 text-[13px] text-slate hover:text-ink"><ArrowLeft className="size-3.5" /> Projects</Link>
      {!p ? <div className="h-24 animate-pulse rounded-lg bg-surface" /> : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
            <div className="max-w-[64ch]">
              <div className="flex items-center gap-3"><h1 className="text-[22px] font-semibold tracking-[-0.01em]">{p.name}</h1><ProjectStatusBadge status={p.status} /></div>
              {p.description && <p className="mt-1 text-slate">{p.description}</p>}
              <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
                <div className="flex gap-1.5"><dt className="text-mist">Department</dt><dd>{p.departmentName ?? '—'}</dd></div>
                <div className="flex gap-1.5"><dt className="text-mist">Owner</dt><dd>{p.ownerName ?? 'Unassigned'}</dd></div>
                <div className="flex gap-1.5"><dt className="text-mist">Start</dt><dd>{fmtDate(p.startDate)}</dd></div>
                <div className="flex gap-1.5"><dt className="text-mist">Target</dt><dd>{fmtDate(p.targetDate)}</dd></div>
              </dl>
            </div>
            <div className="flex gap-2">
              {canManage && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
              {canManage && (confirmDelete
                ? <Button variant="secondary" className="text-danger" onClick={async () => { await remove.mutateAsync(); navigate('/projects') }}>Confirm delete</Button>
                : <Button variant="ghost" size="icon" aria-label="Delete project" onClick={() => setConfirmDelete(true)}><Trash2 /></Button>)}
            </div>
          </header>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Meetings</h2>
              {canMeet && <Button size="sm" onClick={() => setNewMeeting(true)}><Plus /> New meeting</Button>}
            </div>
            {meetings.data?.length ? (
              <ul className="divide-y divide-rule rounded-lg border border-rule bg-surface">
                {meetings.data.map((m) => (
                  <li key={m.id}>
                    <Link to={`/meetings/${m.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-paper">
                      <CalendarClock className="size-4 text-mist" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">{m.title}</p>
                        <p className="text-xs text-mist">{fmtDateTime(m.meetingDate, m.timezone)}</p>
                      </div>
                      <span className="flex items-center gap-1 text-xs text-slate"><FileText className="size-3.5 text-mist" />{m.documentCount}</span>
                      <MeetingStatusBadge status={m.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={CalendarClock} title="No meetings in this project" action={canMeet ? <Button size="sm" onClick={() => setNewMeeting(true)}><Plus /> Add a meeting</Button> : undefined}>
                Add a meeting, then attach its transcript or notes.
              </EmptyState>
            )}
          </section>
          <ProjectMembers projectId={p.id} canEdit={canManage} />
          <ProjectFormDialog open={editing} onOpenChange={setEditing} project={p} />
          <NewMeetingDialog open={newMeeting} onOpenChange={setNewMeeting} defaultProjectId={p.id} />
        </>
      )}
    </div>
  )
}
