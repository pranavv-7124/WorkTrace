import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ArrowLeft } from 'lucide-react'
import { AuthLayout } from './AuthLayout'
import { portalInfo, PORTALS } from './portals'
import { Alert, Field, Input, PasswordInput } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/app/auth/AuthProvider'
import { ApiError } from '@/lib/api'
import { applyServerErrors } from '@/lib/forms'
import { cn } from '@/lib/utils'
import type { Portal } from '@/app/auth/types'

const schema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
})
type Values = z.infer<typeof schema>
const isPortal = (p: string | undefined): p is Portal => p === 'admin' || p === 'manager' || p === 'employee'

export function LoginPage() {
  const { portal } = useParams()
  if (!isPortal(portal)) return <Navigate to="/welcome" replace />
  return <PortalLogin key={portal} portal={portal} />
}

function PortalLogin({ portal }: { portal: Portal }) {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const next = (location.state as { from?: string } | null)?.from ?? '/'
  const [formError, setFormError] = useState<string | null>(null)
  const [suggest, setSuggest] = useState<Portal[]>([])
  const info = portalInfo(portal)
  const { register, handleSubmit, setError, getValues, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null); setSuggest([])
    try { await login(v.email, v.password, portal); navigate(next, { replace: true }) }
    catch (e) {
      if (e instanceof ApiError && e.code === 'PORTAL_MISMATCH') setSuggest(((e.extra.portals as Portal[] | undefined) ?? []).filter(isPortal))
      setFormError(applyServerErrors(e, setError))
    }
  })

  return (
    <AuthLayout
      title={`${info.title} sign in`}
      subtitle={info.does}
      footer={portal === 'admin'
        ? <>New company? <Link to="/register" className="font-medium text-signal hover:underline">Register your company</Link></>
        : <>No account yet? Your company's admin{portal === 'employee' ? ' or manager' : ''} sends you an invitation link to set one up.</>}
    >
      <div className="mb-6 flex items-center justify-between gap-3">
        <Link to="/welcome" className="inline-flex items-center gap-1 text-[13px] text-slate hover:text-ink"><ArrowLeft className="size-3.5" /> All portals</Link>
        <div role="tablist" aria-label="Portal" className="flex rounded-md border border-rule p-0.5 text-xs">
          {PORTALS.map((p) => (
            <Link key={p.portal} role="tab" aria-selected={p.portal === portal} to={`/login/${p.portal}`} state={location.state}
              className={cn('rounded px-2.5 py-1', p.portal === portal ? 'bg-ink font-medium text-on-ink' : 'text-slate hover:text-ink')}>{p.title}</Link>
          ))}
        </div>
      </div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && (
          <Alert>
            {formError}
            {suggest.length > 0 && (
              <span className="mt-2 flex flex-wrap gap-2">
                {suggest.map((p) => (
                  <Link key={p} to={`/login/${p}`} state={{ ...(location.state as object | null), email: getValues('email') }} className="font-medium underline underline-offset-2">Open the {portalInfo(p).title} login</Link>
                ))}
              </span>
            )}
          </Alert>
        )}
        <Field label="Work email" error={errors.email?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} type="email" autoComplete="email" autoFocus invalid={!!errors.email}
            defaultValue={(location.state as { email?: string } | null)?.email} {...register('email')} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="current-password" invalid={!!errors.password} {...register('password')} />}
        </Field>
        <div className="flex justify-end">
          <Link to="/forgot-password" state={{ portal }} className="text-[13px] text-slate hover:text-signal">Forgot your password?</Link>
        </div>
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : `Sign in to the ${info.title.toLowerCase()} portal`}</Button>
      </form>
    </AuthLayout>
  )
}
