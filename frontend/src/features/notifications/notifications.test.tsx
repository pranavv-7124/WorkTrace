import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { NotificationsPage } from './NotificationsPage'
import { mockFetch, renderRoutes } from '@/test/utils'

const org = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role: 'EMPLOYEE' }
const me = { id: 'u1', email: 's@example.com', displayName: 'Saniya Patel', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [org] }
const now = new Date().toISOString()
const items = [
  { id: 'n1', type: 'UPSTREAM_BLOCKED', title: 'Integrate the frontend', body: '“Backend API”, which this waits on, is blocked.', commitmentId: 'c1', meetingId: null, occurredAt: now, readAt: null },
  { id: 'n2', type: 'ASSIGNED', title: 'QA testing', body: 'Om made you the owner', commitmentId: 'c2', meetingId: null, occurredAt: now, readAt: now },
]

function setup() {
  const calls: { url: string; method?: string; body?: unknown }[] = []
  mockFetch((url, init) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
    if (url.endsWith('/auth/me')) return { status: 200, body: { data: me } }
    if (url.includes('/notifications/unread-count')) return { status: 200, body: { data: { count: 1 } } }
    if (url.includes('/notifications/email')) return { status: 200, body: { data: { mode: init?.method === 'PUT' ? JSON.parse(String(init.body)).mode : 'DAILY', emailConfigured: false, digestHour: 8, timeZone: 'Asia/Kolkata' } } }
    if (url.includes('/notifications/preferences')) return { status: 200, body: { data: { muted: init?.method === 'PUT' ? ['COMMENT'] : [] } } }
    if (url.includes('/notifications?')) return { status: 200, body: { data: items } }
    if (url.includes('/read')) return { status: 204 }
    return { status: 200, body: { data: [] } }
  })
  renderRoutes([{ element: <AppShell />, children: [{ path: '/notifications', element: <NotificationsPage /> }, { path: '/commitments/:id', element: <h1>Commitment page</h1> }] }], '/notifications')
  return calls
}

describe('Notifications', () => {
  it('lists notifications, marks one read when opened, and goes to the commitment', async () => {
    const calls = setup()
    fireEvent.click(await screen.findByRole('link', { name: /Integrate the frontend/ }))
    expect(await screen.findByRole('heading', { name: 'Commitment page' })).toBeInTheDocument()
    expect(calls.some((c) => c.url.endsWith('/notifications/n1/read') && c.method === 'POST')).toBe(true)
  })

  it('hides review alerts from employees and saves a muted type', async () => {
    const calls = setup()
    const comments = await screen.findByRole('switch', { name: 'Comments' })
    expect(screen.queryByRole('switch', { name: 'Waiting for review' })).toBeNull()
    await waitFor(() => expect(comments).toBeEnabled())
    fireEvent.click(comments)
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ muted: ['COMMENT'] }))
  })

  it('lets each person choose how notifications are emailed, and says when email is not set up', async () => {
    const calls = setup()
    const daily = await screen.findByRole('radio', { name: /Daily summary/ })
    await waitFor(() => expect(daily).toBeChecked())
    expect(screen.getByText(/Email isn't set up for this WorkTrace yet/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /As they happen/ }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.url.endsWith('/notifications/email'))?.body).toEqual({ mode: 'INSTANT' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: /As they happen/ })).toBeChecked())
  })

  it('shows the unread count on the bell', async () => {
    setup()
    expect(await screen.findByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument()
  })
})
