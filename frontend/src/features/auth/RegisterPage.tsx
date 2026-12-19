import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Check } from 'lucide-react'
import { AuthLayout } from './AuthLayout'
import { Alert, Field, Input, PasswordInput, Select } from '@/components/ui/form'
import { INDUSTRIES, SIZE_BANDS } from '@/features/onboarding/OnboardingPage'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/app/auth/AuthProvider'
import { applyServerErrors, passwordRule } from '@/lib/forms'
import { cn } from '@/lib/utils'

const schema = z.object({
  displayName: z.string().trim().min(2, 'Enter your name (2 to 120 characters).').max(120),
  email: z.email('Enter a valid email address.'),
  password: z.string().min(10, 'Use at least 10 characters.')
    .regex(passwordRule.hasLetter, 'Include at least one letter.')
    .regex(passwordRule.hasOther, 'Include at least one number or symbol.'),
  companyName: z.string().trim().min(2, 'Enter the company name (2 to 160 characters).').max(160),
  industry: z.string().optional(),
  sizeBand: z.string().optional(),
})
type Values = z.infer<typeof schema>

function Rule({ ok, children }: { ok: boolean; children: string }) {
  return (
    <li className={cn('flex items-center gap-1.5 transition-colors', ok ? 'text-ok' : 'text-mist')}>
      <Check className={cn('size-3.5', ok ? 'opacity-100' : 'opacity-40')} />{children}
    </li>
  )
}

export function RegisterPage() {
  const { register: signUp } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const next = (location.state as { from?: string } | null)?.from ?? '/'
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, watch, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })
  const pw = watch('password') ?? ''

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try { await signUp({ ...v, industry: v.industry || undefined, sizeBand: v.sizeBand || undefined }); navigate(next, { replace: true }) }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })

  return (
    <AuthLayout
      title="Register your company"
      subtitle="For founders and company owners. You become the workspace admin and invite your managers and employees."
      footer={<>Already registered? <Link to="/login/admin" state={location.state} className="font-medium text-signal hover:underline">Admin sign in</Link>. Joining a company? Use the invitation link you were sent.</>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert>{formError}</Alert>}
        <Field label="Company name" error={errors.companyName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} autoComplete="organization" autoFocus placeholder="e.g. Northwind Engineering" invalid={!!errors.companyName} {...register('companyName')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Industry" hint="Optional">
            {(id, d) => <Select id={id} aria-describedby={d} defaultValue="" {...register('industry')}><option value="">Choose…</option>{INDUSTRIES.map((i) => <option key={i}>{i}</option>)}</Select>}
          </Field>
          <Field label="Size" hint="Optional">
            {(id, d) => <Select id={id} aria-describedby={d} defaultValue="" {...register('sizeBand')}><option value="">Choose…</option>{SIZE_BANDS.map((x) => <option key={x} value={x}>{x} people</option>)}</Select>}
          </Field>
        </div>
        <Field label="Your full name" error={errors.displayName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} autoComplete="name" invalid={!!errors.displayName} {...register('displayName')} />}
        </Field>
        <Field label="Work email" error={errors.email?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" invalid={!!errors.email} {...register('email')} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" invalid={!!errors.password} {...register('password')} />}
        </Field>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]" aria-label="Password requirements">
          <Rule ok={pw.length >= passwordRule.minLength}>10+ characters</Rule>
          <Rule ok={passwordRule.hasLetter.test(pw)}>A letter</Rule>
          <Rule ok={passwordRule.hasOther.test(pw)}>Number or symbol</Rule>
        </ul>
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Creating your workspace…' : 'Create company workspace'}</Button>
      </form>
    </AuthLayout>
  )
}
