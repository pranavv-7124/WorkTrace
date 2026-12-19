import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { ReportsPage } from './ReportsPage'
import { toMarkdown } from './markdown'
import type { Report } from './types'
import { mockFetch, renderRoutes } from '@/test/utils'

const org = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role: 'MANAGER' }
const me = { id: 'u1', email: 'a@example.com', displayName: 'Asha', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [org] }
const evidence = { meetingId: 'm1', meetingTitle: 'Sprint planning', meetingDate: '2026-12-01T05:00:00Z', quote: 'I will finish the API by Friday.', speaker: 'Arjun', line: 7, document: 'sprint.txt' }
const weekly: Report = {
  kind: 'weekly', title: 'Weekly summary', organization: 'Northwind', generatedAt: '2026-12-11T07:00:00Z', period: { from: '2026-12-05', to: '2026-12-11' },
  sections: [
    { key: 'completed', title: 'Completed', empty: 'Nothing was completed in this period.', items: [] },
    { key: 'overdue', title: 'Overdue now', empty: 'Nothing is overdue.', items: [{ type: 'commitment', id: 'c1', title: 'Finish the API', status: 'IN_PROGRESS', priority: 'HIGH', owner: 'Arjun Rao', project: 'Portal', deadline: '2026-12-04', completedAt: null, daysOverdue: 7, waitingOnThis: 2, blockedReason: null, verification: 'CONFIRMED_FROM_AI', evidence }] },
  ],
}

describe('Reports', () => {
  it('shows each line with its quote and a link to the source meeting, and switches report type', async () => {
    const urls: string[] = []
    mockFetch((url) => {
      urls.push(url)
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me } }
      if (url.includes('/reports/')) return { status: 200, body: { data: url.includes('/reports/overdue') ? { ...weekly, kind: 'overdue', title: 'Overdue commitments', total: 1, period: undefined } : weekly } }
      return { status: 200, body: { data: [] } }
    })
    renderRoutes([{ element: <AppShell />, children: [{ path: '/reports', element: <ReportsPage /> }] }], '/reports')
    expect(await screen.findByText('I will finish the API by Friday.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Sprint planning.*sprint\.txt, line 7/ })).toHaveAttribute('href', '/meetings/m1')
    expect(screen.getByText('7 days overdue')).toBeInTheDocument()
    expect(screen.getByText('2 commitments wait on this')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /Overdue/ }))
    expect(await screen.findByRole('heading', { name: 'Overdue commitments' })).toBeInTheDocument()
    await waitFor(() => expect(urls.some((u) => u.includes('/reports/overdue'))).toBe(true))
  })

  it('exports Markdown that keeps the evidence', () => {
    const md = toMarkdown(weekly)
    expect(md).toContain('# Weekly summary')
    expect(md).toContain('## Overdue now (1)')
    expect(md).toContain('> "I will finish the API by Friday." (Arjun)')
    expect(md).toContain('sprint.txt, line 7')
    expect(md).toContain('Nothing was completed in this period.')
  })
})
