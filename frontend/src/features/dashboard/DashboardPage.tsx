import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, MailPlus, Upload } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { fmtDate } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/app/auth/AuthProvider'
import { can, roleLabel } from '@/app/auth/types'
import { useOrgBase } from '@/features/workspace/api'
import { statusMeta } from '@/features/commitments/meta'
import { GroupedColumns, Legend } from '@/features/analytics/charts'
import { NotificationRow } from '@/features/notifications/NotificationRow'
import { useNotificationActions } from '@/features/notifications/api'
import { ago, DashHeader, Empty, Panel, PanelLink, Stat, WorkList, greeting } from './parts'
import type { AdminDashboard, Dashboard, EmployeeDashboard, ManagerDashboard, Week } from './types'

/** One page, three dashboards: the server decides which from the caller's role in this organization. */
export function DashboardPage() {
  const { orgId, base } = useOrgBase()
  const q = useQuery({ queryKey: ['dashboard', orgId], queryFn: () => api<Dashboard>(`${base}/dashboard`), enabled: !!orgId, refetchInterval: 60_000 })
  if (q.isLoading) return <DashboardSkeleton />
  if (q.isError || !q.data) {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h1 className="text-lg font-semibold text-ink">The dashboard didn't load</h1>
        <p className="mt-2 text-slate">{(q.error as Error | null)?.message ?? 'Try again in a moment.'}</p>
        <Button className="mt-4" onClick={() => q.refetch()}>Try again</Button>
      </div>
    )
  }
  const d = q.data
  return d.kind === 'admin' ? <AdminView d={d} /> : d.kind === 'manager' ? <ManagerView d={d} /> : <EmployeeView d={d} />
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading your dashboard">
      <div className="h-9 w-72 animate-pulse rounded bg-paper" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-[92px] animate-pulse rounded-lg bg-paper" />)}</div>
      <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((i) => <div key={i} className="h-64 animate-pulse rounded-lg bg-paper" />)}</div>
    </div>
  )
}

function Trend({ weeks, title }: { weeks: Week[]; title: string }) {
  const data = weeks.map((w) => {
    const label = new Date(`${w.week}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    return { ...w, label, detail: `of ${label}` }
  })
  const series = [{ key: 'created', label: 'Confirmed', color: 'var(--viz-1)' }, { key: 'completed', label: 'Completed', color: 'var(--viz-2)' }]
  const any = weeks.some((w) => w.created || w.completed)
  return (
    <Panel title={title} sub="Commitments confirmed and completed each week" action={<PanelLink to="/analytics">Analytics</PanelLink>}>
      {any ? <>
        <GroupedColumns data={data} series={series} categoryLabel="Week" ariaLabel={title} />
        <Legend items={series.map((s) => ({ label: s.label, color: s.color, value: weeks.reduce((n, w) => n + Number(w[s.key as 'created']), 0) }))} />
      </> : <Empty>Nothing confirmed or completed in this period yet.</Empty>}
    </Panel>
  )
}

const today = () => fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })

// ---------------------------------------------------------------- Admin

const ACTIVITY: Record<string, string> = {
  'invitation.created': 'invited someone', 'invitation.accepted': 'accepted an invitation', 'invitation.revoked': 'revoked an invitation',
  'invitation.resent': 'resent an invitation', 'user.activated': 'activated their account', 'member.updated': "changed someone's role or permissions",
  'member.deactivated': 'deactivated a member', 'member.reactivated': 'reactivated a member', 'member.removed': 'removed a member',
  'department.created': 'created a department', 'department.deleted': 'deleted a department', 'department.managers_set': 'assigned department managers',
  'team.created': 'created a team', 'team.deleted': 'deleted a team', 'team.members_set': 'updated a team',
}

function AdminView({ d }: { d: AdminDashboard }) {
  const { me, activeOrg } = useAuth()
  const p = d.people
  const active = p.admins + p.managers + p.teamLeads + p.employees + p.viewers
  return (
    <div className="space-y-6">
      <DashHeader title={greeting(me?.displayName ?? '')} sub={<>{activeOrg?.name} · company overview · {today()}</>}
        actions={<>
          <Button asChild variant="secondary"><Link to="/meetings"><Upload className="size-4" /> Add a meeting</Link></Button>
          <Button asChild><Link to="/people?invite=1"><MailPlus className="size-4" /> Invite people</Link></Button>
        </>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="People" value={active} to="/people" note={`${p.managers + p.teamLeads} managers and leads · ${p.employees} employees`} />
        <Stat label="Pending invitations" value={p.pendingInvitations} to="/people?tab=invitations" note={p.deactivated ? `${p.deactivated} deactivated` : 'Waiting for activation'} />
        <Stat label="Open commitments" value={d.commitments.open} to="/commitments" note={`${d.commitments.dueWeek} due this week`} />
        <Stat label="Overdue" value={d.commitments.overdue} tone="danger" to="/commitments?due=overdue" note={`${d.commitments.blocked} blocked`} />
        <Stat label="Completed, 30 days" value={d.commitments.completed30} note={`${d.commitments.completed} completed in total`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="High-risk work" sub="Past due, blocked, or held up by late prerequisites" action={<PanelLink to="/dependencies">Dependencies</PanelLink>}>
          {d.highRisk.length ? (
            <ul className="divide-y divide-rule">
              {d.highRisk.map((r) => (
                <li key={r.id} className="flex gap-3 py-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                  <div className="min-w-0">
                    <Link to={`/commitments/${r.id}`} className="text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{r.title}</Link>
                    <p className="text-xs text-slate">{r.ownerName ?? 'No owner'} · {r.projectName}</p>
                    <p className="mt-0.5 text-xs text-ink">{r.reason}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>No high-risk work right now.</Empty>}
        </Panel>
        <Panel title="Due in the next 7 days" action={<PanelLink to="/commitments?due=week">All</PanelLink>}>
          <WorkList items={d.upcoming} empty="Nothing is due this week." />
        </Panel>
      </div>

      <Panel title="Departments" sub="Who runs each department and how its work stands"
        action={<PanelLink to="/settings?tab=structure">Manage structure</PanelLink>}>
        {d.departments.length ? (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead><tr className="border-b border-rule text-left text-xs text-mist">
                <th className="px-5 py-2 font-medium">Department</th><th className="py-2 font-medium">Managers</th>
                <th className="py-2 text-right font-medium">Teams</th><th className="py-2 text-right font-medium">People</th>
                <th className="py-2 text-right font-medium">Open</th><th className="px-5 py-2 text-right font-medium">Overdue</th>
              </tr></thead>
              <tbody>{d.departments.map((x) => (
                <tr key={x.id} className="border-b border-rule last:border-0">
                  <td className="px-5 py-2.5 font-medium text-ink">{x.name}</td>
                  <td className={cn('py-2.5', x.managers.length ? 'text-ink' : 'text-warn')}>{x.managers.join(', ') || 'No manager assigned'}</td>
                  <td className="py-2.5 text-right tabular-nums">{x.teams}</td>
                  <td className="py-2.5 text-right tabular-nums">{x.people}</td>
                  <td className="py-2.5 text-right tabular-nums">{x.open}</td>
                  <td className={cn('px-5 py-2.5 text-right tabular-nums', x.overdue ? 'font-medium text-danger' : 'text-mist')}>{x.overdue}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>No departments yet. Create them in Settings, then assign a manager to each.</Empty>}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Trend weeks={d.trend} title="Company throughput" />
        <Panel title="Decisions" sub={`${d.decisions.implemented} of ${d.decisions.total} implemented · ${d.decisions.inProgress} in progress`} action={<PanelLink to="/decisions">All decisions</PanelLink>}>
          {d.decisions.recent.length ? (
            <ul className="divide-y divide-rule">{d.decisions.recent.map((x) => (
              <li key={x.id} className="py-2.5">
                <p className="text-[13.5px] text-ink">{x.title}</p>
                <p className="text-xs text-slate">{x.projectName} · {fmtDate(x.decidedOn, { day: 'numeric', month: 'short' })} · {x.status.replace(/_/g, ' ').toLowerCase()}</p>
              </li>
            ))}</ul>
          ) : <Empty>No decisions recorded yet.</Empty>}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Pending invitations" action={<PanelLink to="/people?tab=invitations">Manage</PanelLink>}>
          {d.invitations.length ? (
            <ul className="divide-y divide-rule">{d.invitations.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] text-ink">{i.displayName ?? i.email}</p>
                  <p className="truncate text-xs text-slate">{i.email}{i.teamName ? ` · ${i.teamName}` : ''}</p>
                </div>
                <Badge tone="neutral">{roleLabel[i.role]}</Badge>
                <span className="text-xs text-mist">expires {fmtDate(i.expiresAt, { day: 'numeric', month: 'short' })}</span>
              </li>
            ))}</ul>
          ) : <Empty>No invitations waiting.</Empty>}
        </Panel>
        <Panel title="Recent admin activity" sub="From the audit log">
          {d.activity.length ? (
            <ul className="divide-y divide-rule">{d.activity.map((a, i) => (
              <li key={i} className="flex items-baseline gap-2 py-2 text-[13px]">
                <span className="min-w-0 flex-1 text-ink"><span className="font-medium">{a.actorName ?? 'Someone'}</span> {ACTIVITY[a.action] ?? a.action}</span>
                <span className="shrink-0 text-xs text-mist">{ago(a.createdAt)}</span>
              </li>
            ))}</ul>
          ) : <Empty>Nothing yet.</Empty>}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Manager

function ManagerView({ d }: { d: ManagerDashboard }) {
  const { me, activeOrg } = useAuth()
  const max = Math.max(1, ...d.team.map((m) => m.open))
  const scopeLine = d.scope.all ? 'company-wide access' : `${d.teams.length} ${d.teams.length === 1 ? 'team' : 'teams'}${d.scope.departments ? ` in ${d.scope.departments} ${d.scope.departments === 1 ? 'department' : 'departments'}` : ''}`
  return (
    <div className="space-y-6">
      <DashHeader title={greeting(me?.displayName ?? '')} sub={<>{activeOrg?.name} · {scopeLine} · {today()}</>}
        actions={<>
          {can(activeOrg, 'INVITE_EMPLOYEES') && <Button asChild variant="secondary"><Link to="/people?invite=1"><MailPlus className="size-4" /> Invite to my team</Link></Button>}
          <Button asChild><Link to="/meetings"><Upload className="size-4" /> Add a meeting</Link></Button>
        </>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Team members" value={d.team.length} to="/people" note={d.teams.map((t) => t.name).join(', ') || 'No teams assigned yet'} />
        <Stat label="Open team commitments" value={d.commitments.open} to="/commitments" note={`${d.commitments.inProgress} in progress · ${d.commitments.notStarted} not started`} />
        <Stat label="Overdue" value={d.commitments.overdue} tone="danger" to="/commitments?due=overdue" note={`${d.commitments.dueWeek} due this week`} />
        <Stat label="Blocked" value={d.commitments.blocked} tone="warn" note={`${d.atRiskFromDependencies.length} held up by other work`} />
        <Stat label="To review" value={d.pendingReview} to="/review" note="Meeting suggestions waiting" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Overdue" action={<PanelLink to="/commitments?due=overdue">All</PanelLink>}>
          <WorkList items={d.overdue} empty="Nothing is overdue in your teams." />
        </Panel>
        <Panel title="Due in the next 7 days" action={<PanelLink to="/commitments?due=week">All</PanelLink>}>
          <WorkList items={d.upcoming} empty="Nothing is due this week." />
        </Panel>
      </div>

      <Panel title="Team progress" sub="Counts to balance work, not scores. Overdue work often waits on someone else.">
        {d.team.length ? (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[620px] text-[13px]">
              <thead><tr className="border-b border-rule text-left text-xs text-mist">
                <th className="px-5 py-2 font-medium">Person</th><th className="py-2 font-medium">Open</th>
                <th className="py-2 text-right font-medium">Overdue</th><th className="py-2 text-right font-medium">Blocked</th>
                <th className="py-2 text-right font-medium">Done, 30 days</th><th className="px-5 py-2 text-right font-medium">Last update</th>
              </tr></thead>
              <tbody>{d.team.map((m) => (
                <tr key={m.memberId} className="border-b border-rule last:border-0">
                  <td className="px-5 py-2.5"><Link to={`/commitments?owner=${m.memberId}`} className="font-medium text-ink hover:text-signal hover:underline">{m.name}</Link><span className="block text-xs text-slate">{m.jobTitle ?? roleLabel[m.role]}</span></td>
                  <td className="w-[28%] py-2.5"><span className="flex items-center gap-2"><span className="h-2.5 rounded-r bg-[var(--viz-1)]" style={{ width: `${(m.open / max) * 75}%`, minWidth: m.open ? 3 : 0 }} /><span className="tabular-nums">{m.open}</span></span></td>
                  <td className={cn('py-2.5 text-right tabular-nums', m.overdue ? 'font-medium text-danger' : 'text-mist')}>{m.overdue}</td>
                  <td className={cn('py-2.5 text-right tabular-nums', m.blocked ? 'text-warn' : 'text-mist')}>{m.blocked}</td>
                  <td className="py-2.5 text-right tabular-nums">{m.completed30}</td>
                  <td className="px-5 py-2.5 text-right text-xs text-slate">{ago(m.lastUpdateAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>No one is assigned to your teams yet. An admin assigns teams and departments in Settings.</Empty>}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Blockers and dependencies" sub="Blocked by their owners, or waiting on late work" action={<PanelLink to="/dependencies">Graph</PanelLink>}>
          {d.blocked.length || d.atRiskFromDependencies.length ? (
            <ul className="divide-y divide-rule">
              {d.blocked.map((c) => (
                <li key={c.id} className="py-2.5">
                  <Link to={`/commitments/${c.id}`} className="text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{c.title}</Link>
                  <p className="text-xs text-slate">{c.ownerName ?? 'No owner'} · <span className="text-danger">Blocked{c.blockedReason ? `: ${c.blockedReason}` : ''}</span></p>
                </li>
              ))}
              {d.atRiskFromDependencies.map((r) => (
                <li key={r.id} className="py-2.5">
                  <Link to={`/commitments/${r.id}`} className="text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{r.title}</Link>
                  <p className="text-xs text-slate">{r.ownerName ?? 'No owner'} · <span className="text-warn">{r.reason}</span></p>
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing is blocked or held up.</Empty>}
        </Panel>
        <Panel title="Progress updates" sub="Status changes and comments from your teams">
          {d.updates.length ? (
            <ul className="divide-y divide-rule">{d.updates.map((u, i) => (
              <li key={i} className="py-2.5 text-[13px]">
                <p className="text-ink"><span className="font-medium">{u.actorName}</span>{' '}
                  {u.kind === 'STATUS' ? <>moved <Link to={`/commitments/${u.commitmentId}`} className="font-medium hover:text-signal hover:underline">{u.title}</Link> to {statusMeta[u.detail!].label.toLowerCase()}</>
                    : <>commented on <Link to={`/commitments/${u.commitmentId}`} className="font-medium hover:text-signal hover:underline">{u.title}</Link></>}
                </p>
                {u.note && <p className="mt-0.5 line-clamp-2 text-xs text-slate">{u.note}</p>}
                <p className="text-xs text-mist">{ago(u.at)}</p>
              </li>
            ))}</ul>
          ) : <Empty>No updates from your teams yet.</Empty>}
        </Panel>
      </div>

      <Trend weeks={d.trend} title="Team throughput, last 30 days" />
    </div>
  )
}

// ---------------------------------------------------------------- Employee

function EmployeeView({ d }: { d: EmployeeDashboard }) {
  const { me, activeOrg } = useAuth()
  const { read } = useNotificationActions()
  const c = d.commitments
  return (
    <div className="space-y-6">
      <DashHeader title={greeting(me?.displayName ?? '')}
        sub={<>{activeOrg?.name}{d.teams.length ? ` · ${d.teams.map((t) => t.name).join(', ')}` : ''} · {today()}</>}
        actions={<Button asChild variant="secondary"><Link to="/commitments">All my commitments</Link></Button>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="My open commitments" value={c.open} to="/commitments" note={`${c.inProgress} in progress`} />
        <Stat label="Not started" value={c.notStarted} note="Confirmed, waiting for you to start" />
        <Stat label="Overdue" value={c.overdue} tone="danger" to="/commitments?due=overdue" note={`${c.dueWeek} due this week`} />
        <Stat label="Blocked" value={c.blocked + d.waiting.length} tone="warn" note={`${c.blocked} blocked · ${d.waiting.length} waiting on others`} />
        <Stat label="Completed, 30 days" value={c.completed30} note={`${c.completed} completed in total`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="My work" sub="Open commitments, soonest first. Open one to update its status, comment or add evidence.">
          <WorkList items={d.inProgress} empty="Nothing assigned to you right now." showOwner={false} showStatus />
        </Panel>
        <div className="space-y-4">
          <Panel title="Overdue">
            <WorkList items={d.overdue} empty="Nothing overdue. Nice." showOwner={false} />
          </Panel>
          <Panel title="Blockers" sub="Blocked by you, or waiting on someone else's work">
            {d.blocked.length || d.waiting.length ? (
              <ul className="divide-y divide-rule">
                {d.blocked.map((x) => (
                  <li key={x.id} className="py-2.5">
                    <Link to={`/commitments/${x.id}`} className="text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{x.title}</Link>
                    <p className="text-xs text-danger">Blocked{x.blockedReason ? `: ${x.blockedReason}` : ''}</p>
                  </li>
                ))}
                {d.waiting.map((x) => (
                  <li key={x.id} className="py-2.5">
                    <Link to={`/commitments/${x.id}`} className="text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{x.title}</Link>
                    <p className="text-xs text-warn">{x.reason}</p>
                  </li>
                ))}
              </ul>
            ) : <Empty>Nothing is blocking you. If something does, mark the commitment as blocked and say why; your manager sees it.</Empty>}
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Due in the next 14 days">
          <WorkList items={d.upcoming} empty="Nothing due in the next two weeks." showOwner={false} />
        </Panel>
        <Panel title="Recent updates" action={<PanelLink to="/notifications">All notifications</PanelLink>}>
          {d.recent.length ? <div className="-mx-3">{d.recent.map((n) => <NotificationRow key={n.id} n={n} compact onOpen={(x) => { if (!x.readAt) read.mutate(x.id) }} />)}</div>
            : <Empty>No updates yet.</Empty>}
        </Panel>
      </div>

      <Panel title="My projects" action={<PanelLink to="/projects">All projects</PanelLink>}>
        {d.projects.length ? (
          <ul className="grid gap-x-6 sm:grid-cols-2">{d.projects.map((p) => (
            <li key={p.id} className="flex items-center gap-3 border-b border-rule py-2.5">
              <Link to={`/projects/${p.id}`} className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink hover:text-signal hover:underline">{p.name}</Link>
              <span className="text-xs text-slate">{p.myOpen} mine · {p.teamOpen} open in total</span>
            </li>
          ))}</ul>
        ) : <Empty>You're not on any projects yet.</Empty>}
      </Panel>
    </div>
  )
}
