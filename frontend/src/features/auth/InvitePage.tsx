import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Check } from 'lucide-react'
import { AuthLayout } from './AuthLayout'
import { Alert, Field, Input, PasswordInput } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api, ApiError } from '@/lib/api'
import { applyServerErrors, passwordRule } from '@/lib/forms'
import { cn } from '@/lib/utils'
import { useAuth } from '@/app/auth/AuthProvider'
import { portalOf, roleLabel, type OrgRole } from '@/app/auth/types'

interface Preview {
  organizationName: string; email: string; displayName: string | null; role: OrgRole; jobTitle: string | null
  teamName: string | null; departmentName: string | null; invitedBy: string; expiresAt: string; accountExists: boolean
}

const schema = z.object({
  displayName: z.string().trim().min(2, 'Enter your name (2 to 120 characters).').max(120),
  password: z.string().min(10, 'Use at least 10 characters.')
    .regex(passwordRule.hasLetter, 'Include at least one letter.')
    .regex(passwordRule.hasOther, 'Include at least one number or symbol.'),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: "The passwords don't match." })
type Values = z.infer<typeof schema>

function Rule({ ok, children }: { ok: boolean; children: string }) {
  return <li className={cn('flex items-center gap-1.5', ok ? 'text-ok' : 'text-mist')}><Check className={cn('size-3.5', ok ? 'opacity-100' : 'opacity-40')} />{children}</li>
}

/**
 * Invitation links: a new person sets their own password here and is signed in;
 * someone who already has a WorkTrace account signs in and joins.
 */
export function InvitePage() {
  const { token = '' } = useParams()
  const { status, me, reload, setActiveOrg, logout } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const preview = useQuery({ queryKey: ['invite', token], queryFn: () => api<Preview>(`/invitations/${token}`), retry: false })
  const accept = useMutation({
    mutationFn: () => api<{ organizationId: string }>(`/invitations/${token}/accept`, { method: 'POST' }),
    onSuccess: async (r) => { await reload(); setActiveOrg(r.organizationId); navigate('/', { replace: true }) },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Something went wrong.'),
  })
  const p = preview.data
  const emailMatches = me && p && me.email.toLowerCase() === p.email.toLowerCase()
  const placement = p && [p.jobTitle, p.teamName && `${p.teamName} team`, p.departmentName].filter(Boolean).join(' · ')

  return (
    <AuthLayout
      title={p ? `Join ${p.organizationName}` : 'Invitation'}
      subtitle={p ? <>{p.invitedBy} invited you as {roleLabel[p.role].toLowerCase()}{placement ? <> ({placement})</> : null}.</> : undefined}
    >
      {preview.isPending && <p className="text-slate">Checking the invitation…</p>}
      {preview.isError && <div className="space-y-3"><Alert>{(preview.error as Error).message}</Alert><Link to="/welcome" className="text-[13px] font-medium text-signal hover:underline">Go to sign in</Link></div>}
      {p && (
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {status === 'signed-in' && emailMatches && (
            <Button className="h-10 w-full" onClick={() => accept.mutate()} disabled={accept.isPending}>{accept.isPending ? 'Joining…' : `Join ${p.organizationName}`}</Button>
          )}
          {status === 'signed-in' && !emailMatches && (
            <>
              <Alert tone="warn">You're signed in as {me?.email}. This invitation is for {p.email}.</Alert>
              <Button variant="secondary" className="h-10 w-full" onClick={() => logout()}>Sign out and switch account</Button>
            </>
          )}
          {status !== 'signed-in' && p.accountExists && (
            <>
              <Alert tone="signal">You already have a WorkTrace account as {p.email}. Sign in, and you'll come back here to join.</Alert>
              <Button asChild className="h-10 w-full"><Link to={`/login/${portalOf(p.role)}`} state={{ from: `/invite/${token}`, email: p.email }}>Sign in to join</Link></Button>
            </>
          )}
          {status !== 'signed-in' && !p.accountExists && <Activate token={token} preview={p} />}
        </div>
      )}
    </AuthLayout>
  )
}

function Activate({ token, preview }: { token: string; preview: Preview }) {
  const { activate } = useAuth()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, watch, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema), defaultValues: { displayName: preview.displayName ?? '' },
  })
  const pw = watch('password') ?? ''
  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try { await activate(token, v.password, v.displayName); navigate('/', { replace: true }) }
    catch (e) { setFormError(applyServerErrors(e, setError)) }
  })
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {formError && <Alert>{formError}</Alert>}
      <Field label="Work email" hint="Your sign-in. Set by your company.">
        {(id, d) => <Input id={id} aria-describedby={d} value={preview.email} readOnly className="bg-paper" />}
      </Field>
      <Field label="Your name" error={errors.displayName?.message}>
        {(id, d) => <Input id={id} aria-describedby={d} autoComplete="name" invalid={!!errors.displayName} {...register('displayName')} />}
      </Field>
      <Field label="Choose a password" error={errors.password?.message}>
        {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" autoFocus invalid={!!errors.password} {...register('password')} />}
      </Field>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]" aria-label="Password requirements">
        <Rule ok={pw.length >= passwordRule.minLength}>10+ characters</Rule>
        <Rule ok={passwordRule.hasLetter.test(pw)}>A letter</Rule>
        <Rule ok={passwordRule.hasOther.test(pw)}>Number or symbol</Rule>
      </ul>
      <Field label="Confirm password" error={errors.confirm?.message}>
        {(id, d) => <PasswordInput id={id} aria-describedby={d} autoComplete="new-password" invalid={!!errors.confirm} {...register('confirm')} />}
      </Field>
      <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isSubmitting ? 'Setting up…' : 'Activate account and sign in'}</Button>
      <p className="text-xs text-mist">This link works once and expires {new Date(preview.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.</p>
    </form>
  )
}
