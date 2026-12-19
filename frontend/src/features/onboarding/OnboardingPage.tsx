import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { Alert, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'
import { useAuth } from '@/app/auth/AuthProvider'
import { ExploreDemo } from '@/features/demo/demo'

export const INDUSTRIES = ['Software & IT', 'IT services & consulting', 'University & research', 'Financial services', 'Professional services', 'Operations', 'Other'] as const
export const SIZE_BANDS = ['1-50', '51-200', '201-1000', '1001-5000', '5000+'] as const

const schema = z.object({
  name: z.string().trim().min(2, 'Name must be 2 to 160 characters.').max(160),
  industry: z.enum(INDUSTRIES, { message: 'Choose an industry.' }),
  sizeBand: z.enum(SIZE_BANDS, { message: 'Choose a size.' }),
  description: z.string().max(1000).optional(),
})
type Values = z.infer<typeof schema>

export function OnboardingPage() {
  const { me, reload, setActiveOrg, logout } = useAuth()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try {
      const org = await api<{ id: string }>('/organizations', { method: 'POST', json: { ...v, description: v.description || undefined } })
      await reload(); setActiveOrg(org.id); navigate('/', { replace: true })
    } catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <AuthLayout
      title={me?.memberships.length ? 'Create another organization' : 'Set up your organization'}
      subtitle={<>Hi {me?.displayName.split(' ')[0]}. You'll be its admin and can invite your team next.</>}
      footer={me?.memberships.length
        ? <button type="button" onClick={() => navigate('/')} className="font-medium text-signal hover:underline">Back to your workspace</button>
        : <>Waiting for an invitation instead? Open the link you were sent, or <button type="button" onClick={() => logout()} className="font-medium text-signal hover:underline">sign out</button>.</>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert>{formError}</Alert>}
        <Field label="Organization name" error={errors.name?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus placeholder="e.g. Northwind Engineering" invalid={!!errors.name} {...register('name')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Industry" error={errors.industry?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} defaultValue="" invalid={!!errors.industry} {...register('industry')}>
                <option value="" disabled>Choose…</option>
                {INDUSTRIES.map((i) => <option key={i}>{i}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Size" error={errors.sizeBand?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} defaultValue="" invalid={!!errors.sizeBand} {...register('sizeBand')}>
                <option value="" disabled>Choose…</option>
                {SIZE_BANDS.map((s) => <option key={s} value={s}>{s} people</option>)}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Description" hint="Optional. What does this organization work on?">
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} {...register('description')} />}
        </Field>
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Creating…' : 'Create organization'}</Button>
      </form>
      {!me?.memberships.some((m) => m.isDemo) && <ExploreDemo />}
    </AuthLayout>
  )
}
