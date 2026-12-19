import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { Loader2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/app/auth/AuthProvider'
import type { Portal } from '@/app/auth/types'
import { PORTALS } from './portals'

interface DemoInfo { available: boolean; personas: Record<Portal, { name: string; title: string }> }

/**
 * Offered only where the server runs the public demo: open the sample company in any portal, no account.
 * Hidden everywhere else (including a normal company install).
 */
export function TryDemo() {
  const { tryDemo } = useAuth()
  const navigate = useNavigate()
  const info = useQuery({ queryKey: ['public-demo'], queryFn: () => api<DemoInfo>('/auth/demo'), retry: false, staleTime: 60_000 })
  const [busy, setBusy] = useState<Portal | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!info.data?.available) return null

  async function open(portal: Portal) {
    setBusy(portal); setError(null)
    try { await tryDemo(portal); navigate('/') }
    catch (e) { setError(e instanceof ApiError ? e.message : 'The demo couldn’t be opened. Try again.') }
    finally { setBusy(null) }
  }

  return (
    <section aria-labelledby="demo-heading" className="mt-6 rounded-lg border border-signal/40 bg-signal-wash p-4">
      <h2 id="demo-heading" className="text-[15px] font-semibold text-ink">Try the demo</h2>
      <p className="mt-1 text-[13px] text-slate">
        Look around a sample company with real meetings already processed. No account needed. Everyone shares it, and it starts fresh every night.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {PORTALS.map((p) => {
          const who = info.data.personas[p.portal]
          return (
            <button key={p.portal} type="button" onClick={() => open(p.portal)} disabled={busy !== null}
              className="flex items-center gap-2 rounded-md border border-rule bg-surface px-3 py-2 text-left transition-colors hover:border-signal disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/50">
              {busy === p.portal ? <Loader2 className="size-4 shrink-0 animate-spin text-signal" /> : <p.icon className="size-4 shrink-0 text-ink" />}
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-ink">As {p.title.toLowerCase()}</span>
                <span className="block truncate text-[12px] text-slate">{who?.name}</span>
              </span>
            </button>
          )
        })}
      </div>
      {busy && <p className="mt-2 text-[12px] text-slate" role="status">Opening the demo… the first visit of the day can take up to a minute while it’s prepared.</p>}
      {error && <p className="mt-2 text-[13px] text-danger" role="alert">{error}</p>}
    </section>
  )
}
