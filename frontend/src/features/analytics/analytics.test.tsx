import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { AnalyticsPage, type Analytics } from './AnalyticsPage'
import { mockFetch, renderRoutes } from '@/test/utils'

const org = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role: 'MANAGER' }
const me = { id: 'u1', email: 'a@example.com', displayName: 'Asha', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [org] }
const base: Analytics = {
  days: 90,
  totals: { open: 4, blocked: 1, overdue: 2, no_deadline: 0, created: 6, completed: 2, completed_with_deadline: 2, completed_on_time: 2, rescheduled: 0, avg_days_to_complete: 3 },
  weekly: [{ week: '2026-11-30', created: 4, completed: 1 }, { week: '2026-12-07', created: 2, completed: 1 }],
  status: [{ status: 'IN_PROGRESS', n: 3 }, { status: 'BLOCKED', n: 1 }],
  owners: [{ memberId: 'm1', name: 'Kiran', open: 4, overdue: 2, blocked: 1, completed: 2, onTime: 2, withDeadline: 2 }],
  projects: [{ projectId: 'p1', name: 'Alpha', open: 4, overdue: 2, blocked: 1, completed: 2 }],
  review: [{ status: 'CONFIRMED', n: 5 }, { status: 'REJECTED', n: 1 }],
}

function setup(data: Analytics) {
  const urls: string[] = []
  mockFetch((url) => {
    urls.push(url)
    if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
    if (url.endsWith('/auth/me')) return { status: 200, body: { data: me } }
    if (url.includes('/analytics')) return { status: 200, body: { data } }
    return { status: 200, body: { data: [] } }
  })
  renderRoutes([{ element: <AppShell />, children: [{ path: '/analytics', element: <AnalyticsPage /> }] }], '/analytics')
  return urls
}

describe('Analytics', () => {
  it('does not show a rate from too few completions', async () => {
    setup(base)
    const tile = (await screen.findByText('Finished by the deadline')).parentElement!
    expect(within(tile).getByText('—')).toBeInTheDocument()
    expect(within(tile).getByText(/Needs 3\+ completed with a deadline \(2 so far\)/)).toBeInTheDocument()
  })

  it('shows the rate with its sample once there is enough history', async () => {
    setup({ ...base, totals: { ...base.totals, completed: 4, completed_with_deadline: 4, completed_on_time: 3 } })
    const tile = (await screen.findByText('Finished by the deadline')).parentElement!
    expect(within(tile).getByText('75%')).toBeInTheDocument()
    expect(within(tile).getByText('3 of 4 with a deadline')).toBeInTheDocument()
  })

  it('every chart has a table view with the same numbers', async () => {
    setup(base)
    const card = (await screen.findByText('Confirmed and completed, by week')).closest('section')!
    fireEvent.click(within(card).getByRole('tab', { name: 'table' }))
    expect(within(card).getByRole('table')).toHaveTextContent(/Week of.*Confirmed.*Completed/)
    expect(within(card).getAllByRole('row')).toHaveLength(3)
  })

  it('refetches for a new range, and says so honestly when there is nothing to measure', async () => {
    const urls = setup({ ...base, totals: { ...base.totals, open: 0, completed: 0, created: 0 } })
    await screen.findByText('Nothing to measure yet')
    fireEvent.click(screen.getByRole('radio', { name: 'Last 30 days' }))
    await waitFor(() => expect(urls.some((u) => u.includes('analytics?days=30'))).toBe(true))
  })
})
