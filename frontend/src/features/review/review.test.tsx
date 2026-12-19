import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { ReviewPage } from './ReviewPage'
import { mockFetch, renderRoutes } from '@/test/utils'

const org = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role: 'TEAM_LEAD' }
const item = {
  id: 'i1', type: 'COMMITMENT', description: 'Complete the backend authentication API', ownerText: 'Aman', ownerMemberId: null, ownerName: null,
  deadlineExpression: 'by Friday', deadlineResolved: '2026-12-18', deadlineConfidence: 0.85, condition: null, dependsOnText: null,
  evidenceText: 'I will complete the backend authentication API by Friday.', speaker: 'Aman', lineNumber: 5, documentId: 'd1', confidence: 0.8,
  signals: { owner_supported: true }, explicitFields: [], reviewStatus: 'PENDING', reviewNote: null, reviewedAt: null, mergedIntoId: null, jobId: 'j',
  meetingId: 'm1', meetingTitle: 'Sprint 14 planning', meetingDate: '2026-12-14T04:30:00Z', projectId: 'p1', projectName: 'Portal', documentName: 'standup.txt',
  commitmentId: null, decisionId: null, createdAt: '',
}
const detail = { ...item, history: [], context: [{ number: 4, text: 'Neha: Okay.' }, { number: 5, text: 'Aman: I will complete the backend authentication API by Friday.' }] }

function setup() {
  return mockFetch((url) => {
    if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
    if (url.endsWith('/auth/me')) return { status: 200, body: { data: { id: 'u', email: 'a@b.c', displayName: 'Lead', isSuperAdmin: false, createdAt: '', memberships: [org] } } }
    if (url.includes('/review/i1')) return { status: 200, body: { data: detail } }
    if (url.includes('/review?')) return { status: 200, body: { data: { items: [item], counts: { PENDING: 1 } } } }
    if (url.includes('/members')) return { status: 200, body: { data: [{ id: 'mem1', userId: 'u2', displayName: 'Saniya Shaikh', email: 's@x', role: 'EMPLOYEE', jobTitle: null, joinedAt: '' }] } }
    if (url.includes('/projects')) return { status: 200, body: { data: [] } }
    return { status: 200, body: { data: [] } }
  })
}

describe('Review center', () => {
  it('shows the queue and the evidence in context, and will not confirm a commitment without an owner', async () => {
    setup()
    renderRoutes([{ path: '/review', element: <ReviewPage /> }], '/review')
    expect(await screen.findByText('Sprint 14 planning', { selector: 'span' })).toBeInTheDocument()
    expect(await screen.findByText(/Transcript says “Aman”, not matched to a member/)).toBeInTheDocument()
    expect(screen.getByText('I will complete the backend authentication API by Friday.', { selector: 'mark' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm/ })).toBeDisabled()
    expect(screen.getByText('Choose an owner to confirm.')).toBeInTheDocument()
  })

  it('keyboard: R opens the reject note, choosing an owner enables Confirm', async () => {
    const f = setup()
    renderRoutes([{ path: '/review', element: <ReviewPage /> }], '/review')
    await screen.findByText(/not matched to a member/)
    fireEvent.keyDown(window, { key: 'r' })
    expect(await screen.findByLabelText('Why is this wrong? (optional)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'Saniya Shaikh' }).length).toBeGreaterThan(0))
    fireEvent.change(screen.getByLabelText('Owner'), { target: { value: 'mem1' } })
    expect(screen.getByRole('button', { name: /Confirm/ })).toBeEnabled()
    fireEvent.keyDown(window, { key: 'c' })
    await waitFor(() => expect(f.mock.calls.some(([u, init]) => String(u).endsWith('/review/i1/confirm') && (init as RequestInit)?.method === 'POST')).toBe(true))
    const body = JSON.parse((f.mock.calls.find(([u]) => String(u).endsWith('/confirm'))![1] as RequestInit).body as string)
    expect(body).toMatchObject({ ownerMemberId: 'mem1', deadline: '2026-12-18', title: 'Complete the backend authentication API' })
  })
})
