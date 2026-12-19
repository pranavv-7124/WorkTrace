import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { DashboardPage } from './DashboardPage'
import { PeoplePage } from '@/features/people/PeoplePage'
import { mockFetch, renderRoutes } from '@/test/utils'
import type { OrgRole } from '@/app/auth/types'

const totals = { open: 3, notStarted: 1, inProgress: 1, blocked: 1, overdue: 2, dueWeek: 1, completed: 4, completed30: 2 }
const work = (title: string, extra = {}) => ({ id: title, title, status: 'IN_PROGRESS', priority: 'MEDIUM', deadline: '2026-12-01', projectId: 'p1', projectName: 'Portal', ownerName: 'Eli', ownerMemberId: 'm2', daysOverdue: 10, blockedReason: null, ...extra })
const week = [{ week: '2026-11-30', created: 3, completed: 1 }, { week: '2026-12-07', created: 1, completed: 2 }]

const payload: Record<string, unknown> = {
  admin: {
    kind: 'admin', people: { admins: 1, managers: 2, teamLeads: 0, employees: 5, viewers: 0, deactivated: 1, pendingInvitations: 2 },
    departments: [{ id: 'd1', name: 'Engineering', managers: ['Maya'], teams: 2, people: 4, open: 3, overdue: 1 }, { id: 'd2', name: 'Sales', managers: [], teams: 1, people: 1, open: 0, overdue: 0 }],
    commitments: totals, highRisk: [{ id: 'c1', title: 'Ship the session API', ownerName: 'Pia', projectName: 'Portal', deadline: '2026-12-01', status: 'IN_PROGRESS', reason: 'The deadline passed 10 days ago.' }],
    upcoming: [work('Write release notes', { daysOverdue: null })], decisions: { total: 3, notStarted: 1, inProgress: 1, implemented: 1, recent: [] },
    invitations: [{ id: 'i1', email: 'new@x.dev', displayName: 'New Hire', role: 'EMPLOYEE', expiresAt: '2026-12-18', teamName: 'Platform' }], activity: [], trend: week,
  },
  manager: {
    kind: 'manager', scope: { all: false, teams: 1, departments: 1 }, teams: [{ id: 't1', name: 'Platform', departmentName: 'Engineering', members: 2 }],
    team: [{ memberId: 'm2', name: 'Eli Employee', role: 'EMPLOYEE', jobTitle: 'Engineer', open: 2, overdue: 1, blocked: 1, completed30: 0, lastUpdateAt: null }],
    commitments: totals, overdue: [work('Ship the session API')], upcoming: [], blocked: [work('Build login', { status: 'BLOCKED', blockedReason: 'Waiting on terms' })],
    atRiskFromDependencies: [{ id: 'c9', title: 'Integrate login', ownerName: 'Eli', deadline: null, level: 'MEDIUM', reason: 'Work in another team that this waits on is late.' }],
    updates: [{ kind: 'COMMENT', at: new Date().toISOString(), actorName: 'Eli Employee', commitmentId: 'c1', title: 'Build login', detail: null, note: 'Mock-ups ready' }], trend: week, pendingReview: 4,
  },
  employee: {
    kind: 'employee', commitments: totals, inProgress: [work('Build login', { ownerName: 'Me' })], upcoming: [], overdue: [work('Fix session bug')],
    blocked: [], waiting: [{ id: 'c2', title: 'Integrate login', deadline: null, reason: 'Work in another team that this waits on is blocked.' }],
    recent: [], projects: [{ id: 'p1', name: 'Portal', status: 'ACTIVE', targetDate: null, myOpen: 2, teamOpen: 5 }], teams: [{ id: 't1', name: 'Platform' }],
  },
}

function setup(role: OrgRole, kind: string, permissions: string[] = [], path = '/') {
  const membership = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role, status: 'ACTIVE', permissions }
  const calls: { url: string; method?: string; body?: unknown }[] = []
  mockFetch((url, init) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
    if (url.endsWith('/auth/me')) return { status: 200, body: { data: { id: 'u1', email: 'asha@x.dev', displayName: 'Asha Rao', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [membership] } } }
    if (url.endsWith('/dashboard')) return { status: 200, body: { data: payload[kind] } }
    if (url.endsWith('/members')) return { status: 200, body: { data: [{ id: 'm1', userId: 'u1', displayName: 'Asha Rao', email: 'asha@x.dev', role, jobTitle: null, joinedAt: '', status: 'ACTIVE', permissions, teams: [], managedDepartments: [] }] } }
    if (url.endsWith('/invitations') && init?.method === 'POST') return { status: 201, body: { data: { id: 'i9', emailed: false, inviteUrl: 'http://localhost:5173/invite/secret-token-123' } } }
    if (url.includes('/teams')) return { status: 200, body: { data: [{ id: 't1', name: 'Platform', departmentId: 'd1', departmentName: 'Engineering', description: null, members: [] }] } }
    if (url.includes('/review/pending-count')) return { status: 200, body: { data: { pending: 0 } } }
    if (url.includes('/notifications/unread-count')) return { status: 200, body: { data: { count: 0 } } }
    return { status: 200, body: { data: [] } }
  })
  renderRoutes([{ element: <AppShell />, children: [{ path: '/', element: <DashboardPage /> }, { path: '/people', element: <PeoplePage /> }] }], path)
  return calls
}

describe('Role dashboards', () => {
  it('admin: people, departments, risk and invitations from the server', async () => {
    setup('ORG_ADMIN', 'admin')
    expect(await screen.findByText('Departments')).toBeInTheDocument()
    expect(screen.getByText('No manager assigned')).toBeInTheDocument()
    expect(screen.getByText('Ship the session API')).toBeInTheDocument()
    expect(screen.getByText('New Hire')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Invite people/ })).toHaveAttribute('href', '/people?invite=1')
    expect(screen.getAllByRole('link', { name: /^People/ }).length).toBeGreaterThan(0)
  })

  it('manager: team progress, blockers, dependency risk and updates', async () => {
    setup('MANAGER', 'manager')
    expect(await screen.findByText('Team progress')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Eli Employee' })).toHaveAttribute('href', '/commitments?owner=m2')
    expect(screen.getByText('Blocked: Waiting on terms', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Work in another team that this waits on is late.')).toBeInTheDocument()
    expect(screen.getByText('Mock-ups ready')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Invite to my team/ })).toBeNull() // not allowed to invite
  })

  it('employee: their work, blockers they wait on, and projects', async () => {
    setup('EMPLOYEE', 'employee')
    expect(await screen.findByText('My work')).toBeInTheDocument()
    expect(screen.getByText('Work in another team that this waits on is blocked.')).toBeInTheDocument()
    expect(screen.getByText('2 mine · 5 open in total')).toBeInTheDocument()
    expect(screen.queryByText('Team progress')).toBeNull()
  })
})

describe('People', () => {
  it('a manager allowed to invite can invite an employee into their team and gets a one-time link when email is off', async () => {
    const calls = setup('MANAGER', 'manager', ['INVITE_EMPLOYEES'], '/people?invite=1')
    const dialog = await screen.findByRole('dialog', { name: 'Invite an employee to your team' })
    const role = within(dialog).getByLabelText('Role')
    expect(within(role).getAllByRole('option').map((o) => o.textContent)).toEqual(['Employee', 'Viewer'])
    expect(within(dialog).queryByText('Extra permissions')).toBeNull()
    fireEvent.change(within(dialog).getByLabelText('Full name'), { target: { value: 'New Hire' } })
    fireEvent.change(within(dialog).getByLabelText('Work email'), { target: { value: 'new@x.dev' } })
    await waitFor(() => expect(within(dialog).getAllByRole('option', { name: 'Platform' }).length).toBe(1))
    fireEvent.change(within(dialog).getByLabelText('Team'), { target: { value: 't1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }))
    expect(await screen.findByText('http://localhost:5173/invite/secret-token-123')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/invitations'))!.body).toEqual({ email: 'new@x.dev', displayName: 'New Hire', role: 'EMPLOYEE', teamId: 't1' })
  })

  it('an admin can grant manager permissions while inviting', async () => {
    setup('ORG_ADMIN', 'admin', [], '/people?invite=1')
    const dialog = await screen.findByRole('dialog', { name: 'Invite someone' })
    fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: 'MANAGER' } })
    expect(within(dialog).getByText('Extra permissions')).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: /Company-wide access/ })).toBeInTheDocument()
  })
})
