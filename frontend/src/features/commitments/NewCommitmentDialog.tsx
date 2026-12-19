import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useForm } from 'react-hook-form'
import { Dialog } from '@/components/ui/dialog'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { useMembers } from '@/features/settings/useOrgData'
import { useOrgBase, useProjects, useWorkspaceMutation } from '@/features/workspace/api'
import type { Commitment } from '@/features/workspace/work'

interface Values { title: string; projectId: string; ownerMemberId: string; deadline: string; priority: string; description: string }

export function NewCommitmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate()
  const { activeOrg } = useAuth()
  const { orgId } = useOrgBase()
  const canAssign = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const projects = useProjects({ status: 'ACTIVE' })
  const members = useMembers(orgId)
  const [formError, setFormError] = useState<string | null>(null)
  const create = useWorkspaceMutation<object, Commitment>((base, v) => api(`${base}/commitments`, { method: 'POST', json: v }), ['commitments', 'commitments-summary'])
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<Values>()
  useEffect(() => { if (open) { reset({ title: '', projectId: '', ownerMemberId: '', deadline: '', priority: 'MEDIUM', description: '' }); setFormError(null) } }, [open, reset])

  const onSubmit = handleSubmit(async (v) => {
    try {
      const c = await create.mutateAsync({ ...v, ownerMemberId: canAssign ? v.ownerMemberId || null : undefined, deadline: v.deadline || null, description: v.description || undefined })
      onOpenChange(false); navigate(`/commitments/${c.id}`)
    } catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New commitment" description="For things agreed outside an uploaded meeting. It's marked as added by hand."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button form="commitment-form" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Creating…' : 'Create commitment'}</Button></>}>
      <form id="commitment-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert>{formError}</Alert>}
        <Field label="What will be delivered" error={errors.title?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus invalid={!!errors.title} {...register('title', { required: 'Describe the commitment.', minLength: { value: 3, message: 'At least 3 characters.' } })} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project" error={errors.projectId?.message}>
            {(id, d) => <Select id={id} aria-describedby={d} invalid={!!errors.projectId} {...register('projectId', { required: 'Choose a project.' })}>
              <option value="">Choose…</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
          </Field>
          <Field label="Owner" hint={canAssign ? undefined : 'You can create commitments you own.'}>
            {(id, d) => <Select id={id} aria-describedby={d} disabled={!canAssign} {...register('ownerMemberId')}>
              <option value="">Me</option>{members.data?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</Select>}
          </Field>
          <Field label="Deadline">{(id) => <Input id={id} type="date" {...register('deadline')} />}</Field>
          <Field label="Priority">{(id) => <Select id={id} {...register('priority')}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="CRITICAL">Critical</option></Select>}</Field>
        </div>
        <Field label="Details" hint="Optional">{(id) => <Textarea id={id} rows={3} {...register('description')} />}</Field>
      </form>
    </Dialog>
  )
}
