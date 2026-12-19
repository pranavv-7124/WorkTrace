import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { renderRoutes } from '@/test/utils'
import { PlatformPage } from './PlatformPage'

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const overview = {
  organizations: { total: 3, demo: 1, suspended: 0, newLast30Days: 2 }, users: { total: 9, activeLast7Days: 4, activeLast30Days: 7 },
  work: { meetings: 5, processedMeetings: 4, commitments: 20, openCommitments: 12, overdueCommitments: 3 },
  extraction: { queued: 0, running: 1, failedLast24h: 1, succeededLast24h: 6 }, assistant: { questionsLast7Days: 40, confirmedActionsLast7Days: 5 },
  services: { aiService: { reachable: true, status: 'DEGRADED', model: { status: 'DOWN', provider: 'ollama', model: 'qwen2.5:3b', detail: "Ollama isn't reachable" } },
    reminders: { enabled: true, emailConfigured: false, intervalMinutes: 15, lastFinishedAt: new Date().toISOString(), lastError: null, lastResult: { raised: 2, instantEmails: 0, digestEmails: 0 } } },
}
const acme = { id: 'o2', name: 'Acme', slug: 'acme', isDemo: false, createdAt: '2026-12-01T00:00:00Z', suspendedAt: null, suspendedReason: null, members: 6, meetings: 3, openCommitments: 8, lastActivityAt: new Date().toISOString(), admins: [{ name: 'Ann Admin', email: 'ann@acme.dev' }] }

function setup(superAdmin: boolean) {
  const calls: { url: string; method?: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 't', expiresIn: 900 } })
    if (url.endsWith('/auth/me')) return json(200, { data: { id: 'u1', email: 'p@x.dev', displayName: 'Pranav', isSuperAdmin: superAdmin, createdAt: '2026-12-01', memberships: [{ organizationId: 'o1', name: 'Owner Co', slug: 'o', isDemo: false, role: 'ORG_ADMIN', status: 'ACTIVE', permissions: [] }] } })
    if (url.endsWith('/platform/overview')) return json(200, { data: overview })
    if (url.endsWith('/suspend')) return json(200, { data: { ...acme, suspendedAt: new Date().toISOString(), suspendedReason: 'Unpaid invoice' } })
    if (url.includes('/platform/organizations')) return json(200, { data: [acme] })
    return json(200, { data: [] })
  }))
  renderRoutes([{ element: <AppShell />, children: [{ path: '/platform', element: <PlatformPage /> }] }], '/platform')
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe('Platform console', () => {
  it('shows installation health and organizations, and suspends with a reason', async () => {
    const calls = setup(true)
    expect(await screen.findByText('People active this week')).toBeInTheDocument()
    expect(screen.getByText("Ollama isn't reachable")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Platform' })).toBeInTheDocument()
    const row = (await screen.findByText('Acme')).closest('tr')!
    expect(within(row).getByText('ann@acme.dev')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: /Suspend/ }))
    const dialogSuspend = await screen.findByRole('button', { name: 'Suspend' })
    expect(dialogSuspend).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Unpaid invoice' } })
    fireEvent.click(dialogSuspend)
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/platform/organizations/o2/suspend'))?.body).toEqual({ reason: 'Unpaid invoice' }))
  })

  it('does not exist for anyone else', async () => {
    const calls = setup(false)
    expect(await screen.findByText(/couldn't find|not found|doesn't exist/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Platform' })).toBeNull()
    expect(calls.some((c) => c.url.includes('/platform/'))).toBe(false)
  })
})
