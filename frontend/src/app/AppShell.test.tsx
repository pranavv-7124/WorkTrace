import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { AppShell } from './AppShell'
import { ReviewPage } from '@/features/review/ReviewPage'
import { DecisionsPage } from '@/features/decisions/DecisionsPage'
import { RequireRole } from './auth/guards'
import { mockFetch, renderRoutes } from '@/test/utils'
import type { OrgRole } from './auth/types'

function renderAt(path: string) {
  return renderRoutes([{ element: <AppShell />, children: [
    { path: 'review', element: <ReviewPage /> },
    { path: 'decisions', element: <DecisionsPage /> },
    { path: 'analytics', element: <RequireRole roles={['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD']}><h1>Analytics page</h1></RequireRole> },
  ] }], path)
}

/** A signed-in member with this role; everything else answers with empty data. */
function signedInAs(role: OrgRole) {
  const org = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role, status: 'ACTIVE', permissions: [] }
  return mockFetch((url) => {
    if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
    if (url.endsWith('/auth/me')) return { status: 200, body: { data: { id: 'u1', email: 'a@x.dev', displayName: 'Asha Rao', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [org] } } }
    if (url.includes('/review/pending-count')) return { status: 200, body: { data: { pending: 0 } } }
    if (url.includes('/notifications/unread-count')) return { status: 200, body: { data: { count: 0 } } }
    if (url.includes('/review')) return { status: 200, body: { data: { items: [], counts: {} } } }
    return { status: 200, body: { data: [] } }
  })
}

const links = () => screen.getAllByRole('link').map((a) => a.textContent?.trim()).filter(Boolean)

beforeEach(() => { signedInAs('ORG_ADMIN') })

describe('AppShell', () => {
  it('admins get the company navigation', async () => {
    renderAt('/decisions')
    expect(await screen.findByText('Admin portal')).toBeInTheDocument()
    for (const label of ['Dashboard', 'Review center', 'Meetings', 'Commitments', 'People', 'Projects', 'Decisions', 'Dependencies', 'Analytics', 'Reports', 'Notifications', 'Settings']) {
      expect(screen.getAllByRole('link', { name: label }).length).toBeGreaterThan(0)
    }
  })

  it('managers get their teams’ navigation', async () => {
    signedInAs('MANAGER')
    renderAt('/decisions')
    expect(await screen.findByText('Manager portal')).toBeInTheDocument()
    expect(links()).toEqual(expect.arrayContaining(['Team commitments', 'My team', 'Review center', 'Analytics']))
    expect(links()).not.toContain('People')
  })

  it('employees see only their own work, and manager pages explain themselves instead of breaking', async () => {
    signedInAs('EMPLOYEE')
    renderAt('/analytics')
    expect(await screen.findByText('Employee portal')).toBeInTheDocument()
    expect(links()).toEqual(expect.arrayContaining(['Dashboard', 'My commitments', 'Projects', 'Decisions', 'Notifications', 'Settings']))
    for (const hidden of ['Review center', 'Meetings', 'Analytics', 'Reports', 'Dependencies', 'People', 'My team']) expect(links()).not.toContain(hidden)
    expect(screen.getByRole('heading', { name: "This page isn't part of your portal" })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Analytics page' })).toBeNull()
  })

  it('marks the current page as active', async () => {
    renderAt('/decisions')
    expect(await screen.findByRole('link', { name: 'Decisions' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens the command menu with Ctrl+K and navigates from it', async () => {
    const router = renderAt('/review')
    await screen.findByText('Admin portal')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = await screen.findByPlaceholderText('Jump to a page or run a command')
    fireEvent.change(input, { target: { value: 'Decisions' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(router.state.location.pathname).toBe('/decisions')
  })

  it('switches to the dark theme from the command menu and remembers it', async () => {
    renderAt('/review')
    await screen.findByText('Admin portal')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = await screen.findByPlaceholderText('Jump to a page or run a command')
    fireEvent.change(input, { target: { value: 'dark theme' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('wt-theme')).toBe('dark')
  })

  it('collapses the sidebar and keeps links reachable by name', async () => {
    renderAt('/review')
    await screen.findByText('Admin portal')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Decisions' }).length).toBeGreaterThan(0)
    expect(localStorage.getItem('wt-sidebar')).toBe('collapsed')
  })
})
