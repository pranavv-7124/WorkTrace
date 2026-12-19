import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { FlaskConical, Loader2, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/app/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/form'

const STEPS = ['Creating the sample organization', 'Reading three meeting transcripts', 'Verifying every extracted item against its quote', 'Reviewing the earlier meetings as the team leads', 'Linking dependencies and decisions']

/** Starts the demo build; the caller shows progress while `busy` is true. */
export function useCreateDemo() {
  const { reload, setActiveOrg } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const start = async () => {
    setBusy(true); setError(null)
    try {
      const r = await api<{ organizationId: string }>('/organizations/demo', { method: 'POST' })
      await reload(); setActiveOrg(r.organizationId); navigate('/', { replace: true })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The demo workspace could not be created.')
    } finally { setBusy(false) }
  }
  return { start, busy, error }
}

export function DemoProgress() {
  const [step, setStep] = useState(0)
  useEffect(() => { const t = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 1100); return () => clearInterval(t) }, [])
  return (
    <ol className="space-y-2 text-[13px]" aria-live="polite">
      {STEPS.map((s, i) => (
        <li key={s} className={i < step ? 'text-mist line-through decoration-rule-strong' : i === step ? 'flex items-center gap-2 font-medium text-ink' : 'text-mist'}>
          {i === step && <Loader2 className="size-3.5 animate-spin text-signal" />}{s}
        </li>
      ))}
    </ol>
  )
}

/** Shown under the onboarding form: explore with sample data instead of starting empty. */
export function ExploreDemo() {
  const { start, busy, error } = useCreateDemo()
  return (
    <div className="mt-6 rounded-lg border border-dashed border-rule-strong p-4">
      {busy ? <DemoProgress /> : (
        <>
          <p className="text-[13px] font-medium text-ink">Just looking around?</p>
          <p className="mt-1 text-[13px] text-slate">Open a sample organization with real meetings already processed. One meeting is left for you to review. You can delete it any time.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={start}><FlaskConical className="size-4" /> Explore a demo workspace</Button>
        </>
      )}
    </div>
  )
}

/** Thin banner at the top of every page while a demo organization is active. */
export function DemoBanner() {
  const { activeOrg, me, reload, setActiveOrg, logout } = useAuth()
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!activeOrg?.isDemo) return null
  const shared = activeOrg.slug === 'public-demo'
  const isAdmin = activeOrg.role === 'ORG_ADMIN' && !shared
  const remove = async () => {
    setBusy(true)
    try {
      await api(`/organizations/${activeOrg.organizationId}/demo`, { method: 'DELETE' })
      const next = me?.memberships.find((m) => m.organizationId !== activeOrg.organizationId)
      await reload()
      if (next) setActiveOrg(next.organizationId)
      navigate(next ? '/' : '/onboarding', { replace: true })
    } finally { setBusy(false); setConfirming(false) }
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn/30 bg-warn-wash px-4 py-2 text-[13px] text-ink md:px-8">
      <FlaskConical className="size-4 text-warn" />
      <span className="flex-1">{shared
        ? <>You're in the shared demo. The people and meetings are fictional, other visitors can see your changes, and it starts fresh every night.{' '}
            <button type="button" className="font-medium text-signal hover:underline" onClick={async () => { await logout(); navigate('/welcome', { replace: true }) }}>Leave the demo</button></>
        : "You're in a demo workspace. The people and meetings are fictional, and the sample team can't sign in."}</span>
      {isAdmin && (confirming ? (
        <span className="flex items-center gap-2">
          <span className="text-slate">Delete the demo and everything in it?</span>
          <Button size="sm" variant="danger" onClick={remove} disabled={busy}>{busy ? 'Deleting…' : 'Delete demo'}</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
        </span>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}><Trash2 className="size-3.5" /> Delete demo</Button>
      ))}
    </div>
  )
}
