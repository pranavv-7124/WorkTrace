import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { CalendarClock, FileText, Plus, Search, Users } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { fmtDateTime } from '@/lib/format'
import { useMeetings, useProjects, type MeetingSummary } from '@/features/workspace/api'
import { MeetingStatusBadge } from '@/features/projects/status'
import { NewMeetingDialog } from './NewMeetingDialog'

function monthKey(d: string) { return new Date(d).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }

export function MeetingsPage() {
  const { activeOrg } = useAuth()
  const canCreate = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const [q, setQ] = useState('')
  const [projectId, setProjectId] = useState('')
  const [open, setOpen] = useState(false)
  const meetings = useMeetings({ q: q.trim() || undefined, projectId: projectId || undefined })
  const projects = useProjects()

  const groups = useMemo(() => {
    const g = new Map<string, MeetingSummary[]>()
    for (const m of meetings.data ?? []) g.set(monthKey(m.meetingDate), [...(g.get(monthKey(m.meetingDate)) ?? []), m])
    return [...g.entries()]
  }, [meetings.data])

  return (
    <div className="space-y-6">
      <PageHeader title="Meetings" description="Transcripts and notes your organization has shared with WorkTrace."
        actions={canCreate && <Button onClick={() => setOpen(true)}><Plus /> New meeting</Button>} />
      <div className="flex flex-wrap gap-2">
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Search meetings</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mist" />
          <Input className="h-9 pl-9" placeholder="Search by title" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <Select aria-label="Project" className="h-9 w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>

      {meetings.isPending ? <div className="h-40 animate-pulse rounded-lg border border-rule bg-surface" /> : groups.length ? (
        <div className="space-y-6">
          {groups.map(([month, list]) => (
            <section key={month}>
              <h2 className="mb-2 text-[13px] font-medium text-mist">{month}</h2>
              <ul className="divide-y divide-rule rounded-lg border border-rule bg-surface">
                {list.map((m) => (
                  <li key={m.id}>
                    <Link to={`/meetings/${m.id}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 hover:bg-paper sm:grid-cols-[auto_1fr_auto_auto_auto]">
                      <div className="grid w-11 place-items-center rounded-md border border-rule py-1 text-center leading-tight">
                        <span className="text-[10px] uppercase text-mist">{new Date(m.meetingDate).toLocaleDateString(undefined, { month: 'short' })}</span>
                        <span className="text-[15px] font-semibold text-ink">{new Date(m.meetingDate).getDate()}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{m.title}</p>
                        <p className="truncate text-xs text-mist">{m.projectName} · {fmtDateTime(m.meetingDate, m.timezone)}</p>
                      </div>
                      <span className="hidden items-center gap-1 text-xs text-slate sm:flex"><Users className="size-3.5 text-mist" />{m.participantCount}</span>
                      <span className="hidden items-center gap-1 text-xs text-slate sm:flex"><FileText className="size-3.5 text-mist" />{m.documentCount}</span>
                      <MeetingStatusBadge status={m.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState icon={CalendarClock} title={q || projectId ? 'No meetings match' : 'No meetings yet'} action={canCreate && !q && !projectId ? <Button onClick={() => setOpen(true)}><Plus /> Add a meeting</Button> : undefined}>
          {q || projectId ? 'Try a different search or project.' : 'Create a meeting, attach its transcript, and WorkTrace will find what was agreed.'}
        </EmptyState>
      )}
      <NewMeetingDialog open={open} onOpenChange={setOpen} />
    </div>
  )
}
