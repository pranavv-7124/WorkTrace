import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useForm } from 'react-hook-form'
import { Dialog } from '@/components/ui/dialog'
import { Alert, Field, Input, Select } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'
import { useMembers } from '@/features/settings/useOrgData'
import { useOrgBase, useProjects, useWorkspaceMutation, type MeetingDetail, type Participant } from '@/features/workspace/api'
import { ParticipantPicker } from './ParticipantPicker'

interface Values { title: string; projectId: string; date: string; time: string }
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const today = () => new Date().toLocaleDateString('en-CA')

export function NewMeetingDialog({ open, onOpenChange, defaultProjectId }: { open: boolean; onOpenChange: (o: boolean) => void; defaultProjectId?: string }) {
  const navigate = useNavigate()
  const { orgId } = useOrgBase()
  const projects = useProjects({ status: 'ACTIVE' })
  const members = useMembers(orgId)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const create = useWorkspaceMutation<object, MeetingDetail>((base, v) => api(`${base}/meetings`, { method: 'POST', json: v }), ['meetings', 'projects', 'project'])
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<Values>()

  useEffect(() => {
    if (open) { reset({ title: '', projectId: defaultProjectId ?? '', date: today(), time: '10:00' }); setParticipants([]); setFormError(null) }
  }, [open, defaultProjectId, reset])

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try {
      const m = await create.mutateAsync({ title: v.title, projectId: v.projectId, meetingDate: new Date(`${v.date}T${v.time}`).toISOString(), timezone: tz, participants })
      onOpenChange(false); navigate(`/meetings/${m.id}`)
    } catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  const noProjects = projects.data && projects.data.length === 0
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title="New meeting" description="You'll attach the transcript or notes on the next screen."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button form="meeting-form" type="submit" disabled={isSubmitting || noProjects}>{isSubmitting ? 'Creating…' : 'Create meeting'}</Button></>}>
      {noProjects ? <Alert tone="warn">Create a project first. Every meeting belongs to one.</Alert> : (
        <form id="meeting-form" onSubmit={onSubmit} className="space-y-4" noValidate>
          {formError && <Alert>{formError}</Alert>}
          <Field label="Title" error={errors.title?.message}>
            {(id, d) => <Input id={id} aria-describedby={d} autoFocus placeholder="e.g. Sprint 14 planning" invalid={!!errors.title} {...register('title', { required: 'Enter a title.', minLength: { value: 2, message: 'Title must be 2 to 200 characters.' } })} />}
          </Field>
          <Field label="Project" error={errors.projectId?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} invalid={!!errors.projectId} {...register('projectId', { required: 'Choose a project.' })}>
                <option value="" disabled>Choose a project…</option>
                {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" error={errors.date?.message}>{(id, d) => <Input id={id} aria-describedby={d} type="date" {...register('date', { required: 'Choose a date.' })} />}</Field>
            <Field label="Time" hint={`Your time zone: ${tz}`}>{(id, d) => <Input id={id} aria-describedby={d} type="time" {...register('time', { required: true })} />}</Field>
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-ink">Participants</p>
            <ParticipantPicker value={participants} onChange={setParticipants} members={members.data ?? []} />
            <p className="text-[12.5px] text-mist">Linking a name to a member lets WorkTrace assign that person's commitments to them.</p>
          </div>
        </form>
      )}
    </Dialog>
  )
}
