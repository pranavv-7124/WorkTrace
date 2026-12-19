import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Dialog } from '@/components/ui/dialog'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'
import { useMembers } from '@/features/settings/useOrgData'
import { useDepartments, useTeams, useOrgBase, useWorkspaceMutation, type Project } from '@/features/workspace/api'

interface Values { name: string; description: string; departmentId: string; teamId: string; ownerMemberId: string; startDate: string; targetDate: string; status?: string }

export function ProjectFormDialog({ open, onOpenChange, project, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; project?: Project; onSaved?: (p: Project) => void }) {
  const { orgId } = useOrgBase()
  const departments = useDepartments()
  const teams = useTeams()
  const members = useMembers(orgId)
  const [formError, setFormError] = useState<string | null>(null)
  const save = useWorkspaceMutation<Values, Project>((base, v) =>
    project ? api<Project>(`${base}/projects/${project.id}`, { method: 'PATCH', json: v }) : api<Project>(`${base}/projects`, { method: 'POST', json: v }),
  ['projects', 'project', 'departments'])
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<Values>()

  useEffect(() => {
    if (open) {
      setFormError(null)
      reset({
        name: project?.name ?? '', description: project?.description ?? '', departmentId: project?.departmentId ?? '', teamId: project?.teamId ?? '',
        ownerMemberId: project?.ownerMemberId ?? '', startDate: project?.startDate ?? '', targetDate: project?.targetDate ?? '', status: project?.status,
      })
    }
  }, [open, project, reset])

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try { const p = await save.mutateAsync(v); onOpenChange(false); onSaved?.(p) }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={project ? 'Edit project' : 'New project'} description="Meetings, commitments and decisions are grouped by project."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button form="project-form" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : project ? 'Save changes' : 'Create project'}</Button></>}>
      <form id="project-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert>{formError}</Alert>}
        <Field label="Project name" error={errors.name?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus placeholder="e.g. Customer Portal v2" invalid={!!errors.name} {...register('name', { required: 'Enter a project name.', minLength: { value: 2, message: 'Name must be 2 to 160 characters.' } })} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Department" hint={departments.data?.length === 0 ? 'Admins add departments in Settings.' : undefined}>
            {(id, d) => <Select id={id} aria-describedby={d} {...register('departmentId')}><option value="">None</option>{departments.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
          </Field>
          <Field label="Team" hint="Employees on this team see the project and its work.">
            {(id, d) => <Select id={id} aria-describedby={d} {...register('teamId')}><option value="">No team</option>{teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}{t.departmentName ? ` · ${t.departmentName}` : ''}</option>)}</Select>}
          </Field>
          <Field label="Project owner">
            {(id) => <Select id={id} {...register('ownerMemberId')}><option value="">Unassigned</option>{members.data?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</Select>}
          </Field>
          <Field label="Start date" error={errors.startDate?.message}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" {...register('startDate')} />}
          </Field>
          <Field label="Target date" error={errors.targetDate?.message}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" {...register('targetDate')} />}
          </Field>
          {project && (
            <Field label="Status">
              {(id) => <Select id={id} {...register('status')}><option value="ACTIVE">Active</option><option value="ON_HOLD">On hold</option><option value="COMPLETED">Completed</option><option value="ARCHIVED">Archived</option></Select>}
            </Field>
          )}
        </div>
        <Field label="Description" hint="Optional. What is this project delivering?">
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} {...register('description')} />}
        </Field>
      </form>
    </Dialog>
  )
}
