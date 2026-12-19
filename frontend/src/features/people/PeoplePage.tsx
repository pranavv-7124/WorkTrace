import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Check, Copy, MailPlus, MoreHorizontal, RotateCw, UsersRound } from 'lucide-react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { Alert, Field, Input, Select } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { can, permissionMeta, portalOf, roleHelp, roleLabel, type MemberPermission, type OrgRole } from '@/app/auth/types'
import { useDepartments, useTeams } from '@/features/workspace/api'
import { applyServerErrors } from '@/lib/forms'
import { ApiError } from '@/lib/api'
import { fmtDate, initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useInvitations, useMembers, useOrgMutations, type Delivery, type Invitation, type InvitationStatus, type Member } from '@/features/settings/useOrgData'

const MANAGER_ROLES: OrgRole[] = ['MANAGER', 'TEAM_LEAD']
const statusTone: Record<InvitationStatus, 'signal' | 'ok' | 'neutral' | 'warn'> = { PENDING: 'signal', ACCEPTED: 'ok', EXPIRED: 'warn', REVOKED: 'neutral' }
const menuItem = 'flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 text-[13px] text-ink outline-none data-[highlighted]:bg-paper data-[disabled]:opacity-50'

/** Admins manage everyone; managers see their teams' people and, if allowed, invite employees into them. */
export function PeoplePage() {
  const { activeOrg, me } = useAuth()
  const orgId = activeOrg?.organizationId
  const isAdmin = activeOrg?.role === 'ORG_ADMIN'
  const mayInvite = can(activeOrg, 'INVITE_EMPLOYEES')
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'invitations' && mayInvite ? 'invitations' : 'members'
  const [inviting, setInviting] = useState(false)
  const [delivered, setDelivered] = useState<(Delivery & { email: string }) | null>(null)
  const [editing, setEditing] = useState<Member | null>(null)
  const [filter, setFilter] = useState('')
  const members = useMembers(orgId)
  const invitations = useInvitations(orgId, mayInvite)
  const pending = invitations.data?.filter((i) => i.status === 'PENDING').length ?? 0

  // ?invite=1 (from the dashboards) opens the invite dialog once the role is known, then leaves the URL clean.
  useEffect(() => {
    if (!activeOrg || !params.get('invite')) return
    if (mayInvite) setInviting(true)
    const p = new URLSearchParams(params); p.delete('invite'); setParams(p, { replace: true })
  }, [activeOrg, mayInvite, params, setParams])

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return (members.data ?? []).filter((m) => !f || m.displayName.toLowerCase().includes(f) || m.email?.toLowerCase().includes(f) || m.teams.some((t) => t.name.toLowerCase().includes(f)))
  }, [members.data, filter])

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAdmin ? 'People' : 'My team'}
        description={isAdmin ? 'Everyone in the company: roles, teams, permissions and invitations. Accounts are created by invitation only.'
          : 'The people in the departments and teams you manage.'}
        actions={mayInvite && <Button onClick={() => setInviting(true)}><MailPlus className="size-4" /> {isAdmin ? 'Invite people' : 'Invite an employee'}</Button>}
      />

      {delivered && (
        <Alert tone={delivered.emailed ? 'ok' : 'signal'}>
          {delivered.emailed ? <>Invitation emailed to {delivered.email}. The link works once and expires in 7 days.</> : (
            <span className="block space-y-2">
              <span className="block">Email delivery isn't set up, so share this one-time link with {delivered.email} yourself. It expires in 7 days and won't be shown again.</span>
              <CopyLink url={delivered.inviteUrl!} />
            </span>
          )}
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-md bg-paper p-1 ring-1 ring-rule">
          {[['members', `People${members.data ? ` (${members.data.length})` : ''}`], ...(mayInvite ? [['invitations', `Invitations${pending ? ` (${pending} pending)` : ''}`]] : [])].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'members' ? {} : { tab: id! }, { replace: true })}
              className={cn('rounded px-3 py-1 text-[13px]', tab === id ? 'bg-surface font-medium text-ink shadow-sm' : 'text-slate hover:text-ink')}>{label}</button>
          ))}
        </div>
        {tab === 'members' && <Input aria-label="Filter people" placeholder="Filter by name, email or team" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 w-64" />}
      </div>

      {tab === 'members' ? (
        members.isLoading ? <p className="text-sm text-mist">Loading…</p> : !shown.length ? (
          <EmptyState icon={UsersRound} title={filter ? 'Nobody matches that filter' : 'No people yet'}>
            {isAdmin ? 'Invite managers and employees. They set their own password from the invitation link.' : 'An admin assigns people to your teams.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-rule bg-surface">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead><tr className="border-b border-rule text-left text-xs text-mist">
                <th className="px-4 py-2.5 font-medium">Person</th><th className="py-2.5 font-medium">Role</th><th className="py-2.5 font-medium">Teams and departments</th>
                {isAdmin && <th className="py-2.5 font-medium">Last sign-in</th>}<th className="w-10 py-2.5" />
              </tr></thead>
              <tbody>{shown.map((m) => (
                <tr key={m.id} className={cn('border-b border-rule last:border-0', m.status === 'DEACTIVATED' && 'bg-paper/60')}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className={cn('grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold', m.status === 'DEACTIVATED' ? 'bg-paper text-mist' : 'bg-signal-wash text-signal')}>{initials(m.displayName)}</span>
                      <div className="min-w-0">
                        <p className={cn('font-medium', m.status === 'DEACTIVATED' ? 'text-mist line-through' : 'text-ink')}>{m.displayName}{m.userId === me?.id && <span className="ml-1.5 text-xs font-normal text-mist">(you)</span>}</p>
                        <p className="truncate text-xs text-slate">{[m.jobTitle, m.email].filter(Boolean).join(' · ')}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={m.role === 'ORG_ADMIN' ? 'signal' : 'neutral'}>{roleLabel[m.role]}</Badge>
                      {m.status === 'DEACTIVATED' && <Badge tone="danger">Deactivated</Badge>}
                    </div>
                    {!!m.permissions?.length && <p className="mt-1 text-xs text-slate">{m.permissions.map((p) => permissionMeta[p].label).join(', ')}</p>}
                  </td>
                  <td className="py-3 text-slate">
                    {[...m.managedDepartments.map((d) => `Manages ${d.name}`), ...m.teams.map((t) => t.name)].join(', ') || <span className="text-mist">Not on a team</span>}
                  </td>
                  {isAdmin && <td className="py-3 text-xs text-slate">{m.lastLoginAt ? fmtDate(m.lastLoginAt, { day: 'numeric', month: 'short' }) : 'Never'}</td>}
                  <td className="pr-3">{isAdmin && m.userId !== me?.id && orgId && <MemberMenu orgId={orgId} m={m} onEdit={() => setEditing(m)} />}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      ) : orgId && <InvitationsTable orgId={orgId} items={invitations.data ?? []} loading={invitations.isLoading} onDelivered={setDelivered} />}

      {orgId && inviting && <InviteDialog orgId={orgId} isAdmin={isAdmin} onClose={() => setInviting(false)} onDone={(d) => { setDelivered(d); setInviting(false); setParams({ tab: 'invitations' }, { replace: true }) }} />}
      {orgId && editing && <EditMemberDialog orgId={orgId} m={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-1 text-xs text-ink ring-1 ring-rule">{url}</code>
      <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? 'Copied' : 'Copy link'}
      </Button>
    </span>
  )
}

function MemberMenu({ orgId, m, onEdit }: { orgId: string; m: Member; onEdit: () => void }) {
  const { setStatus, remove } = useOrgMutations(orgId)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'deactivate' | 'remove' | null>(null)
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); setConfirm(null) } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') } }
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger aria-label={`Actions for ${m.displayName}`} className="grid size-8 place-items-center rounded-md text-mist hover:bg-paper hover:text-ink"><MoreHorizontal className="size-4" /></DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-md border border-rule bg-surface p-1 shadow-lg">
            <DropdownMenu.Item className={menuItem} onSelect={onEdit}>Edit role and permissions</DropdownMenu.Item>
            {m.status === 'ACTIVE'
              ? <DropdownMenu.Item className={menuItem} onSelect={() => setConfirm('deactivate')}>Deactivate</DropdownMenu.Item>
              : <DropdownMenu.Item className={menuItem} onSelect={() => run(() => setStatus.mutateAsync({ memberId: m.id, active: true }))}>Reactivate</DropdownMenu.Item>}
            <DropdownMenu.Item className={cn(menuItem, 'text-danger')} onSelect={() => setConfirm('remove')}>Remove from company</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'remove' ? `Remove ${m.displayName}?` : `Deactivate ${m.displayName}?`}
        description={confirm === 'remove'
          ? 'They lose access and leave every team. Their commitments keep their history but show no owner. This cannot be undone; deactivating is usually better.'
          : 'They lose access immediately, but their history, teams and assignments stay. You can reactivate them later.'}
        footer={<>
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="danger" disabled={setStatus.isPending || remove.isPending}
            onClick={() => run(() => confirm === 'remove' ? remove.mutateAsync(m.id) : setStatus.mutateAsync({ memberId: m.id, active: false }))}>
            {confirm === 'remove' ? 'Remove' : 'Deactivate'}
          </Button>
        </>}>
        {error ? <Alert>{error}</Alert> : <p className="text-[13px] text-slate">{m.email}</p>}
      </Dialog>
    </>
  )
}

function PermissionChecks({ value, onChange }: { value: MemberPermission[]; onChange: (v: MemberPermission[]) => void }) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1 text-[13px] font-medium text-ink">Extra permissions</legend>
      {(Object.keys(permissionMeta) as MemberPermission[]).map((p) => (
        <label key={p} className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-signal)]" checked={value.includes(p)}
            onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
          <span><span className="block text-[13px] text-ink">{permissionMeta[p].label}</span><span className="block text-xs text-slate">{permissionMeta[p].hint}</span></span>
        </label>
      ))}
    </fieldset>
  )
}

const inviteSchema = z.object({
  displayName: z.string().trim().min(2, "Enter the person's name.").max(120),
  email: z.email('Enter a valid email address.'),
  role: z.enum(['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'VIEWER']),
  jobTitle: z.string().max(120).optional(),
  departmentId: z.string().optional(),
  teamId: z.string().optional(),
})
type InviteValues = z.infer<typeof inviteSchema>

function InviteDialog({ orgId, isAdmin, onClose, onDone }: { orgId: string; isAdmin: boolean; onClose: () => void; onDone: (d: Delivery & { email: string }) => void }) {
  const { invite } = useOrgMutations(orgId)
  const departments = useDepartments()
  const teams = useTeams()
  const [permissions, setPermissions] = useState<MemberPermission[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const { register, handleSubmit, setError, watch, setValue, formState: { errors, isSubmitting } } = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema), defaultValues: { role: 'EMPLOYEE', departmentId: '', teamId: '' },
  })
  const role = watch('role'); const departmentId = watch('departmentId')
  const teamOptions = (teams.data ?? []).filter((t) => !departmentId || t.departmentId === departmentId)
  const roles: OrgRole[] = isAdmin ? ['EMPLOYEE', 'TEAM_LEAD', 'MANAGER', 'VIEWER', 'ORG_ADMIN'] : ['EMPLOYEE', 'VIEWER']
  const onSubmit = handleSubmit(async (v) => {
    setFormError(null)
    try {
      const r = await invite.mutateAsync({
        email: v.email, displayName: v.displayName, role: v.role, jobTitle: v.jobTitle || undefined,
        departmentId: v.departmentId || undefined, teamId: v.teamId || undefined, permissions: MANAGER_ROLES.includes(v.role) ? permissions : undefined,
      })
      onDone({ ...r, email: v.email })
    } catch (e) { setFormError(applyServerErrors(e, setError)) }
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={isAdmin ? 'Invite someone' : 'Invite an employee to your team'}
      description="They get a secure link to set their own password. Nobody else ever sees it."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button form="invite-form" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Sending…' : 'Send invitation'}</Button></>}>
      <form id="invite-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert>{formError}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={errors.displayName?.message}>{(id, d) => <Input id={id} aria-describedby={d} autoFocus invalid={!!errors.displayName} {...register('displayName')} />}</Field>
          <Field label="Work email" error={errors.email?.message}>{(id, d) => <Input id={id} aria-describedby={d} type="email" invalid={!!errors.email} {...register('email')} />}</Field>
          <Field label="Role" hint={roleHelp[role]} error={errors.role?.message}>
            {(id, d) => <Select id={id} aria-describedby={d} {...register('role')}>{roles.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</Select>}
          </Field>
          <Field label="Job title" hint="Optional">{(id, d) => <Input id={id} aria-describedby={d} placeholder="e.g. Frontend engineer" {...register('jobTitle')} />}</Field>
          <Field label="Department" hint={MANAGER_ROLES.includes(role) ? 'A manager invited to a department (with no team) manages it.' : 'Optional'} error={errors.departmentId?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...register('departmentId', { onChange: () => setValue('teamId', '') })}>
                <option value="">No department</option>{departments.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Team" hint={isAdmin ? 'Optional' : 'Required: one of your teams'} error={errors.teamId?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...register('teamId')}>
                <option value="">{isAdmin ? 'No team' : 'Choose a team'}</option>{teamOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
        {isAdmin && MANAGER_ROLES.includes(role) && <PermissionChecks value={permissions} onChange={setPermissions} />}
      </form>
    </Dialog>
  )
}

function EditMemberDialog({ orgId, m, onClose }: { orgId: string; m: Member; onClose: () => void }) {
  const { updateMember } = useOrgMutations(orgId)
  const [role, setRole] = useState<OrgRole>(m.role)
  const [jobTitle, setJobTitle] = useState(m.jobTitle ?? '')
  const [permissions, setPermissions] = useState<MemberPermission[]>(m.permissions ?? [])
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setError(null)
    try { await updateMember.mutateAsync({ memberId: m.id, role, jobTitle, permissions: MANAGER_ROLES.includes(role) ? permissions : [] }); onClose() }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Edit ${m.displayName}`} description={`Signs in through the ${portalOf(role)} portal with this role.`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={updateMember.isPending}>Save changes</Button></>}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Role" hint={roleHelp[role]}>{(id, d) => (
          <Select id={id} aria-describedby={d} value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
            {(['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'VIEWER'] as OrgRole[]).map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}
          </Select>
        )}</Field>
        <Field label="Job title">{(id, d) => <Input id={id} aria-describedby={d} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />}</Field>
        {MANAGER_ROLES.includes(role) && <PermissionChecks value={permissions} onChange={setPermissions} />}
        {m.role !== role && MANAGER_ROLES.includes(m.role) && !MANAGER_ROLES.includes(role) && m.managedDepartments.length > 0 && (
          <Alert tone="warn">They'll stop managing {m.managedDepartments.map((d) => d.name).join(', ')}.</Alert>
        )}
      </div>
    </Dialog>
  )
}

function InvitationsTable({ orgId, items, loading, onDelivered }: { orgId: string; items: Invitation[]; loading: boolean; onDelivered: (d: Delivery & { email: string }) => void }) {
  const { resend, revoke } = useOrgMutations(orgId)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn() } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.') } }
  if (loading) return <p className="text-sm text-mist">Loading…</p>
  if (!items.length) return <EmptyState icon={MailPlus} title="No invitations yet">Invited people show here until they activate their account.</EmptyState>
  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead><tr className="border-b border-rule text-left text-xs text-mist">
            <th className="px-4 py-2.5 font-medium">Invited</th><th className="py-2.5 font-medium">Role and placement</th><th className="py-2.5 font-medium">Status</th><th className="py-2.5 font-medium">Invited by</th><th className="py-2.5" />
          </tr></thead>
          <tbody>{items.map((i) => (
            <tr key={i.id} className="border-b border-rule last:border-0">
              <td className="px-4 py-3"><p className="font-medium text-ink">{i.displayName ?? i.email}</p><p className="text-xs text-slate">{i.email}</p></td>
              <td className="py-3 text-slate">{roleLabel[i.role]}{[i.teamName, i.departmentName].filter(Boolean).length ? ` · ${[i.teamName, i.departmentName].filter(Boolean).join(', ')}` : ''}</td>
              <td className="py-3">
                <Badge tone={statusTone[i.status]}>{i.status.charAt(0) + i.status.slice(1).toLowerCase()}</Badge>
                <p className="mt-1 text-xs text-mist">{i.status === 'PENDING' ? `Expires ${fmtDate(i.expiresAt, { day: 'numeric', month: 'short' })}${i.emailSentAt ? ' · emailed' : ''}`
                  : i.status === 'ACCEPTED' ? `Joined ${fmtDate(i.acceptedAt, { day: 'numeric', month: 'short' })}` : i.status === 'EXPIRED' ? `Expired ${fmtDate(i.expiresAt, { day: 'numeric', month: 'short' })}` : 'Link disabled'}</p>
              </td>
              <td className="py-3 text-xs text-slate">{i.invitedBy}<br />{fmtDate(i.createdAt, { day: 'numeric', month: 'short' })}</td>
              <td className="py-3 pr-4 text-right">
                {i.status !== 'ACCEPTED' && (
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="ghost" disabled={resend.isPending} onClick={() => run(async () => onDelivered({ ...(await resend.mutateAsync(i.id)), email: i.email }))}>
                      <RotateCw className="size-3.5" /> {i.status === 'PENDING' ? 'New link' : 'Send again'}
                    </Button>
                    {i.status === 'PENDING' && <Button size="sm" variant="ghost" className="text-danger" disabled={revoke.isPending} onClick={() => run(() => revoke.mutateAsync(i.id))}>Revoke</Button>}
                  </span>
                )}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  )
}
