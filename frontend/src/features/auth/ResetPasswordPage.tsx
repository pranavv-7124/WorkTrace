import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AuthLayout } from './AuthLayout'
import { Alert, Field, PasswordInput } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors, passwordRule } from '@/lib/forms'

const schema = z.object({
  password: z.string().min(10, 'Use at least 10 characters.').regex(passwordRule.hasLetter, 'Include at least one letter.').regex(passwordRule.hasOther, 'Include at least one number or symbol.'),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords don’t match.' })
type Values = z.infer<typeof schema>

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [done, setDone] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try { await api('/auth/reset-password', { method: 'POST', json: { token, password: v.password } }); setDone(true) }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <AuthLayout title="Choose a new password" subtitle="You'll be signed out of other devices.">
      {done ? (
        <div className="space-y-4">
          <Alert tone="ok">Password changed. Sign in with your new password.</Alert>
          <Button asChild className="h-10 w-full"><Link to="/welcome">Go to sign in</Link></Button>
        </div>
      ) : !token ? (
        <Alert>This reset link is incomplete. <Link to="/forgot-password" className="underline">Request a new one</Link>.</Alert>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {formError && <Alert>{formError} <Link to="/forgot-password" className="underline">Request a new link</Link></Alert>}
          <Field label="New password" error={errors.password?.message}>
            {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" autoFocus invalid={!!errors.password} {...register('password')} />}
          </Field>
          <Field label="Confirm new password" error={errors.confirm?.message}>
            {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" invalid={!!errors.confirm} {...register('confirm')} />}
          </Field>
          <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save new password'}</Button>
        </form>
      )}
    </AuthLayout>
  )
}
