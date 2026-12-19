import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, RotateCcw, Search } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useAuth } from '@/app/auth/AuthProvider'
import { NotFoundPage } from '@/app/NotFoundPage'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Overview {
  organizations: { total: number; demo: number; suspended: number; newLast30Days: number }
  users: { total: number; activeLast7Days: number; activeLast30Days: number }
  work: { meetings: number; processedMeetings: number; commitments: number; openCommitments: number; overdueCommitments: number }
  extraction: { queued: number; running: number; failedLast24h: number; succeededLast24h: number }
  assistant: { questionsLast7Days: number; confirmedActionsLast7Days: number }
  services: {
    aiService: { reachable: boolean; status: string; model: { provider?: string; model?: string; status?: string; detail?: string } | null }
    reminders: { enabled: boolean; emailConfigured: boolean; intervalMinutes: number; lastFinishedAt: string | null; lastError: string | null; lastResult: Record<string, number> | null }
  }
}
interface Org {
  id: string; name: string; slug: string; isDemo: boolean; createdAt: string; suspendedAt: string | null; suspendedReason: string | null
  members: number; meetings: number; openCommitments: number; lastActivityAt: string | null; admins: { name: string; email: string }[]
}

const ago = (iso: string | null) => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

function Figure({ label, value, detail, tone }: { label: string; value: number | string; detail?: string; tone?: 'warn' | 'danger' }) {
  return (
    <div className="rounded-lg border border-rule bg-surface px-4 py-3.5">
      <p className="text-[13px] text-slate">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums text-ink', tone === 'warn' && 'text-warn', tone === 'danger' && 'text-danger')}>{value}</p>
      {detail && <p className="mt-0.5 text-xs text-mist">{detail}</p>}
    </div>
  )
}

function Service({ name, ok, detail }: { name: string; ok: boolean | 'warn'; detail: string }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', ok === true ? 'bg-ok' : ok === 'warn' ? 'bg-warn' : 'bg-danger')} aria-hidden />
      <div><p className="text-[13px] font-medium text-ink">{name}</p><p className="text-xs text-slate">{detail}</p></div>
    </li>
  )
}

/** For the people who run this WorkTrace installation: its health and its organizations, as counts only. */
export function PlatformPage() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [target, setTarget] = useState<Org | null>(null)
  const [reason, setReason] = useState('')
  const overview = useQuery({ queryKey: ['platform', 'overview'], queryFn: () => api<Overview>('/platform/overview'), enabled: !!me?.isSuperAdmin, refetchInterval: 60_000 })
  const orgs = useQuery({ queryKey: ['platform', 'orgs', q], queryFn: () => api<Org[]>(`/platform/organizations${q ? `?q=${encodeURIComponent(q)}` : ''}`), enabled: !!me?.isSuperAdmin })
  const change = useMutation({
    mutationFn: ({ org, action }: { org: Org; action: 'suspend' | 'restore' }) => api<Org>(`/platform/organizations/${org.id}/${action}`, { method: 'POST', json: action === 'suspend' ? { reason } : undefined }),
    onSuccess: () => { setTarget(null); setReason(''); void qc.invalidateQueries({ queryKey: ['platform'] }) },
  })
  if (!me?.isSuperAdmin) return <NotFoundPage />
  const o = overview.data
  const ai = o?.services.aiService
  const rem = o?.services.reminders
  return (
    <div className="space-y-8">
      <PageHeader title="Platform" description="The health of this WorkTrace installation and the organizations on it. You see counts and names only, never their meetings, commitments or conversations." />

      {o && (
        <>
          <section aria-label="Usage" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Figure label="Organizations" value={o.organizations.total} detail={`${o.organizations.newLast30Days} new in 30 days${o.organizations.demo ? ` · ${o.organizations.demo} demo` : ''}`} />
            <Figure label="People active this week" value={o.users.activeLast7Days} detail={`${o.users.total} accounts, ${o.users.activeLast30Days} active in 30 days`} />
            <Figure label="Open commitments" value={o.work.openCommitments} detail={`${o.work.overdueCommitments} overdue · ${o.work.commitments} confirmed in total`} tone={o.work.overdueCommitments ? 'warn' : undefined} />
            <Figure label="Meetings processed" value={o.work.processedMeetings} detail={`of ${o.work.meetings} meetings`} />
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-rule bg-surface p-5">
              <h2 className="text-sm font-semibold">Services</h2>
              <ul className="mt-2 divide-y divide-rule">
                <Service name="AI service" ok={!ai?.reachable ? false : ai.model?.status === 'UP' ? true : 'warn'}
                  detail={!ai?.reachable ? "Not reachable. Extraction waits; the assistant answers from verified data." : ai.model?.status === 'UP' ? `${ai.model.provider} · ${ai.model.model}` : ai.model?.detail ?? 'Model unavailable; the rule-based extractor is used.'} />
                <Service name="Background reminders" ok={!rem?.enabled ? 'warn' : rem.lastError ? false : true}
                  detail={!rem?.enabled ? 'Turned off (REMINDERS=off).' : rem.lastError ? `Last run failed: ${rem.lastError}` : `Every ${rem.intervalMinutes} min · last run ${ago(rem.lastFinishedAt)}${rem.lastResult ? ` · ${rem.lastResult.raised ?? 0} raised, ${(rem.lastResult.instantEmails ?? 0) + (rem.lastResult.digestEmails ?? 0)} emails` : ''}`} />
                <Service name="Email" ok={rem?.emailConfigured ? true : 'warn'} detail={rem?.emailConfigured ? 'SMTP is configured; invitations and summaries are sent.' : 'Not set up. Invitation links are shown to the person inviting instead.'} />
              </ul>
            </div>
            <div className="rounded-lg border border-rule bg-surface p-5">
              <h2 className="text-sm font-semibold">Activity</h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-[13px]">
                <div><dt className="text-slate">Extractions in the last 24 h</dt><dd className="font-medium tabular-nums text-ink">{o.extraction.succeededLast24h} done{o.extraction.failedLast24h ? <span className="text-danger"> · {o.extraction.failedLast24h} failed</span> : ''}</dd></div>
                <div><dt className="text-slate">Waiting or running</dt><dd className="font-medium tabular-nums text-ink">{o.extraction.queued + o.extraction.running}</dd></div>
                <div><dt className="text-slate">Assistant questions this week</dt><dd className="font-medium tabular-nums text-ink">{o.assistant.questionsLast7Days}</dd></div>
                <div><dt className="text-slate">Changes confirmed in chat</dt><dd className="font-medium tabular-nums text-ink">{o.assistant.confirmedActionsLast7Days}</dd></div>
                <div><dt className="text-slate">Suspended organizations</dt><dd className={cn('font-medium tabular-nums', o.organizations.suspended ? 'text-danger' : 'text-ink')}>{o.organizations.suspended}</dd></div>
              </dl>
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="orgs-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="orgs-heading" className="text-sm font-semibold">Organizations</h2>
          <label className="relative block w-64">
            <span className="sr-only">Search organizations</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-mist" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" className="h-9 w-full rounded-md border border-rule-strong bg-surface pl-8 pr-3 text-[13px]" />
          </label>
        </div>
        <div className="relative overflow-x-auto rounded-lg border border-rule bg-surface">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="border-b border-rule text-xs text-slate">
              <tr><th className="px-4 py-2.5 font-medium">Organization</th><th className="px-3 py-2.5 font-medium">Admins</th><th className="px-3 py-2.5 text-right font-medium">People</th>
                <th className="px-3 py-2.5 text-right font-medium">Meetings</th><th className="px-3 py-2.5 text-right font-medium">Open work</th><th className="px-3 py-2.5 font-medium">Last activity</th><th className="px-3 py-2.5"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {orgs.data?.map((org) => (
                <tr key={org.id} className={cn(org.suspendedAt && 'bg-danger-wash/40')}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">{org.name}{org.isDemo && <span className="ml-1.5 rounded bg-paper px-1.5 py-0.5 text-[11px] text-slate">demo</span>}</p>
                    {org.suspendedAt ? <p className="text-xs text-danger">Suspended {ago(org.suspendedAt)}: {org.suspendedReason}</p> : <p className="text-xs text-mist">Since {new Date(org.createdAt).toLocaleDateString()}</p>}
                  </td>
                  <td className="px-3 py-3 text-slate">{org.admins.map((a) => <span key={a.email} className="block">{a.name} <span className="text-mist">{a.email}</span></span>)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{org.members}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{org.meetings}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{org.openCommitments}</td>
                  <td className="px-3 py-3 text-slate">{ago(org.lastActivityAt)}</td>
                  <td className="px-3 py-3 text-right">
                    {org.suspendedAt
                      ? <Button size="sm" variant="secondary" disabled={change.isPending} onClick={() => change.mutate({ org, action: 'restore' })}><RotateCcw /> Restore</Button>
                      : <Button size="sm" variant="secondary" onClick={() => { setTarget(org); setReason('') }}><Ban /> Suspend</Button>}
                  </td>
                </tr>
              ))}
              {orgs.data?.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-slate">No organizations match “{q}”.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={!!target} onOpenChange={(v) => { if (!v) setTarget(null) }} title={`Suspend ${target?.name ?? ''}?`}
        description="Every member loses access until you restore it. Nothing is deleted."
        footer={<>
          <Button variant="secondary" onClick={() => setTarget(null)}>Cancel</Button>
          <Button variant="danger" disabled={reason.trim().length < 3 || change.isPending} onClick={() => target && change.mutate({ org: target, action: 'suspend' })}>Suspend</Button>
        </>}>
        <label htmlFor="suspend-reason" className="text-[13px] font-medium text-ink">Reason</label>
        <input id="suspend-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="For example: unpaid invoice"
          className="mt-1.5 h-9 w-full rounded-md border border-rule-strong bg-surface px-3 text-[14px]" />
        {change.isError && <p className="mt-2 text-[13px] text-danger" role="alert">{(change.error as Error).message}</p>}
      </Dialog>
    </div>
  )
}
