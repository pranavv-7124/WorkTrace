import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { applyServerErrors } from '@/lib/forms'
import { INDUSTRIES, SIZE_BANDS } from '@/features/onboarding/OnboardingPage'
import { useOrgDetail, useOrgMutations } from './useOrgData'

interface Values { name: string; description: string; industry: string; sizeBand: string }

export function OrganizationPanel({ orgId }: { orgId: string }) {
  const { activeOrg, reload } = useAuth()
  const canEdit = atLeast(activeOrg?.role, 'ORG_ADMIN')
  const org = useOrgDetail(orgId)
  const { update } = useOrgMutations(orgId)
  const [saved, setSaved] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, reset, setError, formState: { errors, isDirty, isSubmitting } } = useForm<Values>()

  useEffect(() => {
    if (org.data) reset({ name: org.data.name, description: org.data.description ?? '', industry: org.data.industry ?? '', sizeBand: org.data.sizeBand ?? '' })
  }, [org.data, reset])

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null); setSaved(false)
    try {
      await update.mutateAsync({ name: v.name, description: v.description, ...(v.industry ? { industry: v.industry } : {}), ...(v.sizeBand ? { sizeBand: v.sizeBand } : {}) })
      await reload(); setSaved(true)
    } catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  if (org.isPending) return <p className="text-slate">Loading…</p>
  if (!org.data) return <Alert>Couldn't load this organization.</Alert>

  return (
    <form onSubmit={onSubmit} className="max-w-xl space-y-4" noValidate>
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate">
        <span>{org.data.memberCount} {org.data.memberCount === 1 ? 'member' : 'members'}</span>
        <span aria-hidden>·</span>
        <span>Created {new Date(org.data.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        {org.data.isDemo && <Badge tone="warn">Demo workspace</Badge>}
      </div>
      {!canEdit && <Alert tone="signal">Only admins can change organization details.</Alert>}
      {formError && <Alert>{formError}</Alert>}
      {saved && !isDirty && <Alert tone="ok">Changes saved.</Alert>}
      <fieldset disabled={!canEdit} className="space-y-4">
        <Field label="Name" error={errors.name?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.name} {...register('name', { required: 'Enter a name.', minLength: { value: 2, message: 'Name must be 2 to 160 characters.' } })} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Industry">
            {(id) => <Select id={id} {...register('industry')}><option value="">Not set</option>{INDUSTRIES.map((i) => <option key={i}>{i}</option>)}</Select>}
          </Field>
          <Field label="Size">
            {(id) => <Select id={id} {...register('sizeBand')}><option value="">Not set</option>{SIZE_BANDS.map((s) => <option key={s} value={s}>{s} people</option>)}</Select>}
          </Field>
        </div>
        <Field label="Description">
          {(id) => <Textarea id={id} rows={3} {...register('description')} />}
        </Field>
        {canEdit && <Button type="submit" disabled={!isDirty || isSubmitting}>{isSubmitting ? 'Saving…' : 'Save changes'}</Button>}
      </fieldset>
    </form>
  )
}
