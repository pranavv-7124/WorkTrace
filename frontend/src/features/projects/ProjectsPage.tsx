import { useState } from 'react'
import { Link } from 'react-router'
import { CalendarClock, FolderKanban, Plus, Search, UserRound } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { fmtDate, relativeDay } from '@/lib/format'
import { useDepartments, useProjects } from '@/features/workspace/api'
import { ProjectFormDialog } from './ProjectForm'
import { ProjectStatusBadge } from './status'

export function ProjectsPage() {
  const { activeOrg } = useAuth()
  const canCreate = atLeast(activeOrg?.role, 'MANAGER')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [open, setOpen] = useState(false)
  const projects = useProjects({ q: q.trim() || undefined, status: status || undefined, departmentId: departmentId || undefined })
  const departments = useDepartments()
  const filtering = !!(q || status || departmentId)

  return (
    <div className="space-y-6">
      <PageHeader title="Projects" description="Group meetings, commitments and decisions by the work they belong to."
        actions={canCreate && <Button onClick={() => setOpen(true)}><Plus /> New project</Button>} />

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Search projects</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mist" />
          <Input className="h-9 pl-9" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <Select aria-label="Status" className="h-9 w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="ON_HOLD">On hold</option><option value="COMPLETED">Completed</option><option value="ARCHIVED">Archived</option>
        </Select>
        {!!departments.data?.length && (
          <Select aria-label="Department" className="h-9 w-auto" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">All departments</option>{departments.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        )}
        {filtering && <Button variant="ghost" size="sm" onClick={() => { setQ(''); setStatus(''); setDepartmentId('') }}>Clear filters</Button>}
      </div>

      {projects.isPending ? (
        <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-36 animate-pulse rounded-lg border border-rule bg-surface" />)}</div>
      ) : projects.data?.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {projects.data.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="group flex flex-col rounded-lg border border-rule bg-surface p-5 transition-colors hover:border-rule-strong">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate font-semibold text-ink group-hover:text-signal">{p.name}</h2>
                  <p className="text-[13px] text-mist">{p.departmentName ?? 'No department'}</p>
                </div>
                <ProjectStatusBadge status={p.status} />
              </div>
              {p.description && <p className="mt-2 line-clamp-2 text-[13px] text-slate">{p.description}</p>}
              <div className="mt-auto flex flex-wrap gap-x-5 gap-y-1 pt-4 text-[12.5px] text-slate">
                <span className="flex items-center gap-1.5"><UserRound className="size-3.5 text-mist" />{p.ownerName ?? 'No owner'}</span>
                <span className="flex items-center gap-1.5"><CalendarClock className="size-3.5 text-mist" />{p.meetingCount} {p.meetingCount === 1 ? 'meeting' : 'meetings'}{p.lastMeetingAt && `, ${new Date(p.lastMeetingAt) > new Date() ? 'next' : 'last'} ${relativeDay(p.lastMeetingAt).toLowerCase()}`}</span>
                {p.targetDate && <span>Target {fmtDate(p.targetDate)}</span>}
              </div>
            </Link>
          ))}
        </div>
      ) : filtering ? (
        <EmptyState icon={Search} title="No projects match">Try a different search or clear the filters.</EmptyState>
      ) : (
        <EmptyState icon={FolderKanban} title="No projects yet" action={canCreate ? <Button onClick={() => setOpen(true)}><Plus /> Create the first project</Button> : undefined}>
          {canCreate ? 'Projects hold the meetings you upload and the commitments that come out of them.' : 'A manager or admin can create projects. They will appear here.'}
        </EmptyState>
      )}
      <ProjectFormDialog open={open} onOpenChange={setOpen} />
    </div>
  )
}
