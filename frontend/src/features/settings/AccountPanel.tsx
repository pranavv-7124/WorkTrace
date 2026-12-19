import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, Field, PasswordInput } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { portalLabel, portalOf, roleLabel } from '@/app/auth/types'
import { api } from '@/lib/api'
import { applyServerErrors, passwordRule } from '@/lib/forms'

const schema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: z.string().min(10, 'Use at least 10 characters.')
    .regex(passwordRule.hasLetter, 'Include at least one letter.').regex(passwordRule.hasOther, 'Include at least one number or symbol.'),
  confirm: z.string(),
}).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: "The passwords don't match." })
type Values = z.infer<typeof schema>

export function AccountPanel() {
  const { me } = useAuth()
  const [done, setDone] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, reset, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })
  const onSubmit = handleSubmit(async (v) => {
    setFormError(null); setDone(false)
    try { await api('/auth/change-password', { method: 'POST', json: { currentPassword: v.currentPassword, newPassword: v.newPassword } }); setDone(true); reset() }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })
  if (!me) return null
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <section>
        <h3 className="mb-3 font-semibold text-ink">Profile</h3>
        <dl className="grid gap-x-6 gap-y-3 text-[14px] sm:grid-cols-[130px_1fr]">
          <dt className="text-slate">Name</dt><dd className="text-ink">{me.displayName}</dd>
          <dt className="text-slate">Email</dt><dd className="text-ink">{me.email}</dd>
          <dt className="text-slate">Member since</dt><dd className="text-ink">{new Date(me.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
          <dt className="text-slate">Companies</dt>
          <dd className="space-y-1.5">{me.memberships.map((m) => (
            <p key={m.organizationId} className="flex flex-wrap items-center gap-2 text-ink">{m.name}
              <span className="text-mist">{roleLabel[m.role]} · {portalLabel[portalOf(m.role)]} portal</span>
              {m.status === 'DEACTIVATED' && <Badge tone="danger">Deactivated</Badge>}
            </p>
          ))}</dd>
        </dl>
      </section>
      <section>
        <h3 className="mb-1 font-semibold text-ink">Change password</h3>
        <p className="mb-4 text-[13px] text-slate">You stay signed in here; other devices are signed out.</p>
        <form onSubmit={onSubmit} className="max-w-sm space-y-4" noValidate>
          {formError && <Alert>{formError}</Alert>}
          {done && <Alert tone="ok">Password changed. Other sessions were signed out.</Alert>}
          <Field label="Current password" error={errors.currentPassword?.message}>{(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="current-password" invalid={!!errors.currentPassword} {...register('currentPassword')} />}</Field>
          <Field label="New password" hint="10+ characters, with a letter and a number or symbol" error={errors.newPassword?.message}>{(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" invalid={!!errors.newPassword} {...register('newPassword')} />}</Field>
          <Field label="Confirm new password" error={errors.confirm?.message}>{(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" invalid={!!errors.confirm} {...register('confirm')} />}</Field>
          <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Change password'}</Button>
        </form>
      </section>
    </div>
  )
}
