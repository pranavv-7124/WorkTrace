import { useState, type FormEvent } from 'react'
import { Building2, Trash2, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert, Input, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { useAuth } from '@/app/auth/AuthProvider'
import { can, roleLabel } from '@/app/auth/types'
import { api, ApiError } from '@/lib/api'
import { useDepartments, useTeams, useWorkspaceMutation, type Department, type Team } from '@/features/workspace/api'
import { useMembers } from './useOrgData'

function TeamMembersDialog({ team, onClose }: { team: Team | null; onClose: () => void }) {
  const { activeOrg } = useAuth()
  const members = useMembers(activeOrg?.organizationId)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [lastTeam, setLastTeam] = useState<string | null>(null)
  if (team && team.id !== lastTeam) { setLastTeam(team.id); setPicked(new Set(team.members.map((m) => m.memberId))) }
  const save = useWorkspaceMutation<string[]>((base, ids) => api(`${base}/teams/${team!.id}/members`, { method: 'PUT', json: { memberIds: ids } }), ['teams'])
  return (
    <Dialog open={!!team} onOpenChange={(o) => !o && onClose()} title={`Members of ${team?.name ?? ''}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={save.isPending} onClick={async () => { await save.mutateAsync([...picked]); onClose() }}>Save</Button></>}>
      <ul className="space-y-1">
        {members.data?.map((m) => (
          <li key={m.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-paper">
              <input type="checkbox" className="size-4 accent-[var(--color-signal)]" checked={picked.has(m.id)}
                onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n })} />
              <span className="flex-1 text-ink">{m.displayName}</span><span className="text-xs text-mist">{m.email}</span>
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

function DepartmentManagersDialog({ dept, onClose }: { dept: Department; onClose: () => void }) {
  const { activeOrg } = useAuth()
  const members = useMembers(activeOrg?.organizationId)
  const [picked, setPicked] = useState(() => new Set(dept.managers.map((m) => m.memberId)))
  const [error, setError] = useState<string | null>(null)
  const save = useWorkspaceMutation<string[]>((base, ids) => api(`${base}/departments/${dept.id}/managers`, { method: 'PUT', json: { memberIds: ids } }), ['departments', 'teams', 'projects', 'dashboard'])
  const eligible = (members.data ?? []).filter((m) => (m.role === 'MANAGER' || m.role === 'TEAM_LEAD') && m.status === 'ACTIVE')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Managers of ${dept.name}`}
      description="They see this department's teams, people and projects, and staff its teams."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={save.isPending} onClick={async () => {
        setError(null)
        try { await save.mutateAsync([...picked]); onClose() } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') }
      }}>Save</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {eligible.length ? (
        <ul className="space-y-1">{eligible.map((m) => (
          <li key={m.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-paper">
              <input type="checkbox" className="size-4 accent-[var(--color-signal)]" checked={picked.has(m.id)}
                onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(m.id); else n.delete(m.id); setPicked(n) }} />
              <span className="text-[13.5px] text-ink">{m.displayName}</span>
              <span className="text-xs text-mist">{roleLabel[m.role]}</span>
            </label>
          </li>
        ))}</ul>
      ) : <p className="text-[13px] text-slate">No managers or team leads yet. Invite one, or change someone's role on the People page.</p>}
    </Dialog>
  )
}

export function StructurePanel() {
  const { activeOrg } = useAuth()
  const canEdit = can(activeOrg, 'MANAGE_STRUCTURE')
  const isAdmin = activeOrg?.role === 'ORG_ADMIN'
  const [managing, setManaging] = useState<Department | null>(null)
  const departments = useDepartments()
  const teams = useTeams()
  const [deptName, setDeptName] = useState('')
  const [teamName, setTeamName] = useState('')
  const [teamDept, setTeamDept] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [editingTeam, setEditingTeam] = useState<Team | null>(null)
  const addDept = useWorkspaceMutation<string>((base, name) => api(`${base}/departments`, { method: 'POST', json: { name } }), ['departments'])
  const delDept = useWorkspaceMutation<string>((base, id) => api(`${base}/departments/${id}`, { method: 'DELETE' }), ['departments', 'teams', 'projects'])
  const addTeam = useWorkspaceMutation<{ name: string; departmentId?: string }>((base, v) => api(`${base}/teams`, { method: 'POST', json: v }), ['teams', 'departments'])
  const delTeam = useWorkspaceMutation<string>((base, id) => api(`${base}/teams/${id}`, { method: 'DELETE' }), ['teams', 'departments'])
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn() } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') } }

  const submitDept = (e: FormEvent) => { e.preventDefault(); if (deptName.trim().length >= 2) void run(async () => { await addDept.mutateAsync(deptName.trim()); setDeptName('') }) }
  const submitTeam = (e: FormEvent) => { e.preventDefault(); if (teamName.trim().length >= 2) void run(async () => { await addTeam.mutateAsync({ name: teamName.trim(), departmentId: teamDept || undefined }); setTeamName('') }) }

  return (
    <div className="space-y-8">
      {!canEdit && <Alert tone="signal">Admins, and managers an admin allows, can change departments and teams. Department managers can staff the teams in their departments.</Alert>}
      {error && <Alert>{error}</Alert>}
      <section>
        <h3 className="mb-1 flex items-center gap-2 font-semibold"><Building2 className="size-4 text-mist" /> Departments</h3>
        <p className="mb-3 text-[13px] text-slate">Each department's managers see its teams, people and projects in the Manager portal.</p>
        {canEdit && (
          <form onSubmit={submitDept} className="mb-3 flex max-w-md gap-2">
            <Input aria-label="New department name" className="h-9" placeholder="e.g. Engineering" value={deptName} onChange={(e) => setDeptName(e.target.value)} />
            <Button type="submit" size="sm" className="h-9" disabled={deptName.trim().length < 2}>Add</Button>
          </form>
        )}
        {departments.data?.length ? (
          <ul className="divide-y divide-rule rounded-lg border border-rule">
            {departments.data.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink">{d.name}</span>
                  <span className={d.managers.length ? 'block text-xs text-slate' : 'block text-xs text-warn'}>{d.managers.length ? `Managed by ${d.managers.map((m) => m.displayName).join(', ')}` : 'No manager assigned'}</span>
                </span>
                <span className="text-xs text-mist">{d.teamCount} {d.teamCount === 1 ? 'team' : 'teams'} · {d.projectCount} {d.projectCount === 1 ? 'project' : 'projects'}</span>
                {isAdmin && <Button size="sm" variant="secondary" onClick={() => setManaging(d)}>Managers</Button>}
                {canEdit && <Button size="icon" variant="ghost" aria-label={`Delete ${d.name}`} onClick={() => run(() => delDept.mutateAsync(d.id))}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-mist">No departments yet.</p>}
      </section>

      <section>
        <h3 className="mb-1 flex items-center gap-2 font-semibold"><Users className="size-4 text-mist" /> Teams</h3>
        <p className="mb-3 text-[13px] text-slate">Employees see their team's projects and work. Link a project to a team on the project's page.</p>
        {canEdit && (
          <form onSubmit={submitTeam} className="mb-3 flex max-w-xl flex-wrap gap-2">
            <Input aria-label="New team name" className="h-9 min-w-48 flex-1" placeholder="e.g. Platform team" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
            <Select aria-label="Team department" className="h-9 w-48" value={teamDept} onChange={(e) => setTeamDept(e.target.value)}>
              <option value="">No department</option>{departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
            <Button type="submit" size="sm" className="h-9" disabled={teamName.trim().length < 2}>Add team</Button>
          </form>
        )}
        {teams.data?.length ? (
          <ul className="divide-y divide-rule rounded-lg border border-rule">
            {teams.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">{t.name} <span className="font-normal text-mist">{t.departmentName ? `· ${t.departmentName}` : ''}</span></p>
                  <p className="truncate text-xs text-slate">{t.members.length ? t.members.map((m) => m.displayName).join(', ') : 'No members yet'}</p>
                </div>
                {(canEdit || activeOrg?.role === 'MANAGER') && <Button size="sm" variant="secondary" onClick={() => setEditingTeam(t)}>Members</Button>}
                {canEdit && <Button size="icon" variant="ghost" aria-label={`Delete ${t.name}`} onClick={() => run(() => delTeam.mutateAsync(t.id))}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-mist">No teams yet.</p>}
      </section>
      <TeamMembersDialog team={editingTeam} onClose={() => setEditingTeam(null)} />
      {managing && <DepartmentManagersDialog dept={managing} onClose={() => setManaging(null)} />}
    </div>
  )
}
