import { useState } from 'react'
import { Link } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AuthLayout } from './AuthLayout'
import { Alert, Field, Input } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'

const schema = z.object({ email: z.email('Enter a valid email address.') })
type Values = z.infer<typeof schema>

export function ForgotPasswordPage() {
  const [sent, setSent] = useState<{ devResetUrl?: string } | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try { setSent(await api<{ devResetUrl?: string }>('/auth/forgot-password', { method: 'POST', json: v })) }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <AuthLayout title="Reset your password" subtitle="Enter the email you signed up with." footer={<Link to="/welcome" className="font-medium text-signal hover:underline">Back to sign in</Link>}>
      {sent ? (
        <div className="space-y-3">
          <Alert tone="ok">If an account exists for that email, a reset link has been created. It expires in 30 minutes.</Alert>
          {sent.devResetUrl && (
            <Alert tone="warn">
              Email delivery isn't set up yet, so in development the link is shown here:{' '}
              <a href={sent.devResetUrl.replace(/^https?:\/\/[^/]+/, '')} className="font-medium underline">Open reset link</a>
            </Alert>
          )}
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {formError && <Alert>{formError}</Alert>}
          <Field label="Work email" error={errors.email?.message}>
            {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" autoFocus invalid={!!errors.email} {...register('email')} />}
          </Field>
          <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Sending…' : 'Send reset link'}</Button>
        </form>
      )}
    </AuthLayout>
  )
}
