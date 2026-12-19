import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { renderRoutes } from '@/test/utils'

const membership = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role: 'EMPLOYEE', status: 'ACTIVE', permissions: [] }
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function setup(events: string[]) {
  let unread = 0
  const calls: string[] = []
  let push: ((s: string) => void) | null = null
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url)
    if (url.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 't', expiresIn: 900 } })
    if (url.endsWith('/auth/me')) return json(200, { data: { id: 'u1', email: 'e@x.dev', displayName: 'Eli', isSuperAdmin: false, createdAt: '2026-12-01', memberships: [membership] } })
    if (url.endsWith('/events')) {
      const stream = new ReadableStream<Uint8Array>({ start(c) { const enc = new TextEncoder(); push = (s) => c.enqueue(enc.encode(s)); push('event: ready\ndata: {"retryMs":3000}\n\n') } })
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    }
    if (url.includes('/notifications/unread-count')) return json(200, { data: { count: unread } })
    return json(200, { data: [] })
  }))
  renderRoutes([{ element: <AppShell />, children: [{ path: '/', element: <p>Home</p> }] }], '/')
  return { calls, setUnread: (n: number) => { unread = n }, send: (kind: string) => push!(`event: change\ndata: {"kind":"${kind}"}\n\n`), events }
}

afterEach(() => vi.unstubAllGlobals())

describe('Live updates', () => {
  it('refreshes the notification bell when the server says something changed', async () => {
    const s = setup([])
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument()
    await waitFor(() => expect(s.calls.some((u) => u.endsWith('/organizations/o1/events'))).toBe(true))
    s.setUnread(3)
    s.send('commitments')
    expect(await screen.findByRole('button', { name: 'Notifications, 3 unread' }, { timeout: 3000 })).toBeInTheDocument()
  })

  it('a notifications-only signal refreshes notifications, not other data', async () => {
    const s = setup([])
    await screen.findByText('Home')
    await waitFor(() => expect(s.calls.some((u) => u.endsWith('/events'))).toBe(true))
    const before = s.calls.filter((u) => u.includes('/review/pending-count')).length
    s.setUnread(1)
    s.send('notifications')
    expect(await screen.findByRole('button', { name: 'Notifications, 1 unread' }, { timeout: 3000 })).toBeInTheDocument()
    expect(s.calls.filter((u) => u.includes('/review/pending-count')).length).toBe(before)
  })
})
