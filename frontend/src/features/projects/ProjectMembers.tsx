import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus, X } from 'lucide-react'
import { api } from '@/lib/api'
import { useOrgBase } from '@/features/workspace/api'
import { useMembers } from '@/features/settings/useOrgData'

interface ProjectMember { memberId: string; name: string; jobTitle: string | null; status: 'ACTIVE' | 'DEACTIVATED'; addedAt: string }

/**
 * People added to a project on top of its team and department. Managers pick from the people they can see;
 * admins can add anyone. Adding someone lets them see this project only.
 */
export function ProjectMembers({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const key = ['project-members', orgId, projectId]
  const list = useQuery({ queryKey: key, queryFn: () => api<ProjectMember[]>(`${base}/projects/${projectId}/members`), enabled: !!orgId })
  const people = useMembers(canEdit ? orgId : undefined)
  const [pick, setPick] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (memberIds: string[]) => api<ProjectMember[]>(`${base}/projects/${projectId}/members`, { method: 'PUT', json: { memberIds } }),
    onSuccess: (d) => { qc.setQueryData(key, d); setError(null); setPick('') },
    onError: (e) => setError(e instanceof Error ? e.message : 'That could not be saved.'),
  })
  const current = list.data ?? []
  const options = useMemo(() => (people.data ?? []).filter((m) => m.status === 'ACTIVE' && !current.some((c) => c.memberId === m.id)), [people.data, current])
  if (!list.data?.length && !canEdit) return null
  return (
    <section aria-labelledby="project-people">
      <h2 id="project-people" className="text-sm font-semibold">Also on this project</h2>
      <p className="mt-1 text-[13px] text-slate">People from other teams who work on this project. They see this project only.</p>
      {current.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {current.map((m) => (
            <li key={m.memberId} className="flex items-center gap-1.5 rounded-full border border-rule bg-surface py-1 pl-3 pr-1.5 text-[13px] text-ink">
              {m.name}{m.jobTitle ? <span className="text-mist">· {m.jobTitle}</span> : null}{m.status !== 'ACTIVE' && <span className="text-mist">(deactivated)</span>}
              {canEdit && (
                <button type="button" aria-label={`Remove ${m.name} from this project`} disabled={save.isPending}
                  onClick={() => save.mutate(current.filter((c) => c.memberId !== m.memberId).map((c) => c.memberId))}
                  className="grid size-5 place-items-center rounded-full text-mist hover:bg-paper hover:text-danger"><X className="size-3" /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="mt-3 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); if (pick) save.mutate([...current.map((c) => c.memberId), pick]) }}>
          <label htmlFor="add-project-member" className="sr-only">Add a person to this project</label>
          <select id="add-project-member" value={pick} onChange={(e) => setPick(e.target.value)}
            className="h-9 flex-1 rounded-md border border-rule-strong bg-surface px-2.5 text-[13px] text-ink">
            <option value="">Choose a person…</option>
            {options.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.teams.length ? ` (${m.teams.map((t) => t.name).join(', ')})` : ''}</option>)}
          </select>
          <button type="submit" disabled={!pick || save.isPending} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-signal px-3 text-[13px] font-medium text-white hover:bg-signal-hover disabled:opacity-40">
            <UserPlus className="size-4" aria-hidden /> Add
          </button>
        </form>
      )}
      {error && <p className="mt-2 text-[13px] text-danger" role="alert">{error}</p>}
    </section>
  )
}
