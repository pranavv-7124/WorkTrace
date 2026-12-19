import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { renderRoutes } from '@/test/utils'
import type { OrgRole } from '@/app/auth/types'
import { AssistantPage } from './AssistantPage'
import { Markdown } from './Markdown'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

const welcome = {
  admin: { portal: 'admin', welcome: "Hello! I can help you understand your organization's progress, commitments and operational risks.", suggestions: ['Which department has the most pending commitments?', 'Show all high-risk blockers'] },
  manager: { portal: 'manager', welcome: "Hello! I can help you manage your team's commitments, deadlines and blockers.", suggestions: ["Show my team's pending commitments"] },
  employee: { portal: 'employee', welcome: 'Hello! I can help you understand your assigned work, deadlines and project updates.', suggestions: ['What tasks are assigned to me?', 'What is blocking my task?'] },
}
const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('')
const proposal = { id: 'a1', type: 'complete', summary: 'Mark “Build login” as completed (it\'s in progress now)', status: 'PROPOSED', expiresAt: new Date(Date.now() + 600_000).toISOString(), result: null, commitment: { id: 'c1', title: 'Build login' } }
const proposeStream = () => new Response(sse([['meta', { conversationId: 'conv1', title: 'x' }], ['delta', { text: 'I can do this once you confirm:' }], ['done', { messageId: 'm5', references: [], composer: 'verified', intent: 'action:complete', proposedActions: [proposal] }]]), { status: 200 })
const answer = 'You have **2** open commitments.\n\n1. [Build login](/commitments/c1) · due Fri 11 Dec\n2. Write docs'

function setup(role: OrgRole, opts: { ask?: (body: { message: string; conversationId?: string }) => Response; conversations?: unknown[]; path?: string } = {}) {
  const portal = role === 'ORG_ADMIN' ? 'admin' : role === 'MANAGER' ? 'manager' : 'employee'
  const membership = { organizationId: 'o1', name: 'Northwind', slug: 'n', isDemo: false, role, status: 'ACTIVE', permissions: [] }
  const calls: { url: string; method?: string; body?: any }[] = []
  let conversations = opts.conversations ?? []
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method: init?.method, body })
    if (url.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 't', expiresIn: 900 } })
    if (url.endsWith('/auth/me')) return json(200, { data: { id: 'u1', email: 'a@x.dev', displayName: 'Asha Rao', isSuperAdmin: false, createdAt: '2026-12-11', memberships: [membership] } })
    if (url.endsWith('/assistant/ask')) return opts.ask ? opts.ask(body) : new Response(sse([['meta', { conversationId: 'conv1', title: body.message }], ['stage', { label: 'Checking your access' }], ['delta', { text: answer.slice(0, 20) }], ['delta', { text: answer.slice(20) }], ['done', { messageId: 'm2', references: [{ type: 'commitment', id: 'c1', title: 'Build login', url: '/commitments/c1' }], composer: 'verified', intent: 'list' }]]), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    if (url.includes('/assistant/actions/')) {
      const choice = url.endsWith('/confirm') ? 'EXECUTED' : 'CANCELLED'
      return json(200, { data: { action: { ...proposal, status: choice }, message: { id: 'm9', role: 'assistant', content: choice === 'EXECUTED' ? 'Done. Build login is now completed.' : 'Okay, I left it as it was.', references: [], composer: 'verified', createdAt: new Date().toISOString() } } })
    }
    if (url.endsWith('/assistant')) return json(200, { data: { ...welcome[portal], writer: { available: false, provider: 'ollama', model: null, detail: null } } })
    if (url.endsWith('/assistant/conversations') && init?.method === 'DELETE') { conversations = []; return json(204) }
    if (url.match(/\/assistant\/conversations\/[^/]+$/) && init?.method === 'DELETE') { conversations = conversations.filter((c: any) => !url.endsWith(c.id)); return json(204) }
    if (url.endsWith('/assistant/conversations')) return json(200, { data: conversations })
    if (url.endsWith('/assistant/conversations/old1')) return json(200, { data: { id: 'old1', title: 'Earlier', messages: [
      { id: 'u0', role: 'user', content: 'What is overdue?', references: [], composer: null, createdAt: '2026-12-10T10:00:00Z' },
      { id: 'a0', role: 'assistant', content: 'There are **3** overdue commitments.', references: [], composer: 'verified', createdAt: '2026-12-10T10:00:01Z' }] } })
    if (url.includes('/review/pending-count')) return json(200, { data: { pending: 0 } })
    if (url.includes('/notifications/unread-count')) return json(200, { data: { count: 0 } })
    return json(200, { data: [] })
  }))
  const router = renderRoutes([{ element: <AppShell />, children: [
    { path: '/', element: <p>Home page</p> }, { path: '/assistant', element: <AssistantPage /> }, { path: '/commitments/:id', element: <p>Commitment page</p> },
  ] }], opts.path ?? '/assistant')
  return { calls, router }
}

afterEach(() => vi.unstubAllGlobals())

describe('AI assistant', () => {
  it.each([['ORG_ADMIN', 'admin'], ['MANAGER', 'manager'], ['EMPLOYEE', 'employee']] as const)('%s sees the role welcome, its own suggestions and the nav entry', async (role, portal) => {
    setup(role)
    expect(await screen.findByText(welcome[portal].welcome)).toBeInTheDocument()
    for (const s of welcome[portal].suggestions) expect(screen.getByRole('button', { name: s })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /AI Assistant/ }).length).toBeGreaterThan(0)
    expect(screen.getByText(/AI model is offline/)).toBeInTheDocument()
  })

  it('streams an answer with formatting, source links and a verified label; the question goes as plain text', async () => {
    const { calls, router } = setup('EMPLOYEE')
    fireEvent.click(await screen.findByRole('button', { name: 'What tasks are assigned to me?' }))
    expect(await screen.findByText('Verified answer from your workspace data')).toBeInTheDocument()
    expect(screen.getByText('What tasks are assigned to me?')).toBeInTheDocument()
    const bubble = screen.getByText('2').closest('div')!
    expect(screen.getByText('2').tagName).toBe('STRONG')
    expect(within(bubble.parentElement!).getAllByRole('link', { name: 'Build login' })[0]).toHaveAttribute('href', '/commitments/c1')
    const ask = calls.find((c) => c.url.endsWith('/assistant/ask'))!
    expect(ask.body).toEqual({ message: 'What tasks are assigned to me?' })
    // The follow-up continues the same conversation.
    fireEvent.change(screen.getByLabelText('Ask the assistant'), { target: { value: 'and tomorrow?' } })
    fireEvent.keyDown(screen.getByLabelText('Ask the assistant'), { key: 'Enter' })
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/assistant/ask'))).toHaveLength(2))
    expect(calls.filter((c) => c.url.endsWith('/assistant/ask'))[1]!.body).toEqual({ message: 'and tomorrow?', conversationId: 'conv1' })
    fireEvent.click(screen.getAllByRole('link', { name: 'Build login' })[0]!)
    await waitFor(() => expect(router.state.location.pathname).toBe('/commitments/c1'))
  })

  it('Shift+Enter makes a new line instead of sending', async () => {
    const { calls } = setup('EMPLOYEE')
    const input = await screen.findByLabelText('Ask the assistant')
    fireEvent.change(input, { target: { value: 'first line' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(calls.some((c) => c.url.endsWith('/assistant/ask'))).toBe(false)
  })

  it('shows a clear error and retries the same question', async () => {
    let n = 0
    const { calls } = setup('MANAGER', { ask: (b) => (++n === 1
      ? new Response(JSON.stringify({ code: 'X', detail: 'The assistant could not answer.' }), { status: 500 })
      : new Response(sse([['meta', { conversationId: 'c2', title: b.message }], ['delta', { text: 'Your team has **4** open commitments.' }], ['done', { messageId: 'm9', references: [], composer: 'verified', intent: 'count', note: 'The language model is unavailable, so this is the verified answer.' }]]), { status: 200 })) })
    fireEvent.click(await screen.findByRole('button', { name: "Show my team's pending commitments" }))
    expect(await screen.findByText('The assistant could not answer.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/language model is unavailable/)).toBeInTheDocument()
    expect(screen.queryByText('The assistant could not answer.')).not.toBeInTheDocument()
    expect(calls.filter((c) => c.url.endsWith('/assistant/ask')).map((c) => c.body.message)).toEqual(["Show my team's pending commitments", "Show my team's pending commitments"])
    expect(screen.getAllByText("Show my team's pending commitments", { selector: 'p' })).toHaveLength(1)
  })

  it('opens, deletes and clears conversations from history', async () => {
    const { calls } = setup('ORG_ADMIN', { conversations: [{ id: 'old1', title: 'Earlier', updatedAt: new Date().toISOString(), messages: 2 }, { id: 'old2', title: 'Another', updatedAt: '2026-11-01T00:00:00Z', messages: 2 }] })
    const list = await screen.findByRole('list', { name: 'Conversations' })
    fireEvent.click(await within(list).findByText('Earlier'))
    expect(await screen.findByText('What is overdue?')).toBeInTheDocument()
    fireEvent.click(within(list).getByRole('button', { name: 'Delete “Another”' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/assistant/conversations/old2'))).toBe(true))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all conversations' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/assistant/conversations'))).toBe(true))
    expect(await screen.findByText('Your conversations will appear here.')).toBeInTheDocument()
  })

  it('floating widget opens on other pages and is hidden on the assistant page', async () => {
    setup('EMPLOYEE', { path: '/' })
    await screen.findByText('Home page')
    fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant' }))
    const panel = await screen.findByRole('dialog', { name: 'AI Assistant' })
    expect(await within(panel).findByText(welcome.employee.welcome)).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('link', { name: 'Open full page' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open AI Assistant' })).not.toBeInTheDocument())
  })
})

describe('assistant actions', () => {
  it('shows a proposed change with Confirm and Cancel, and only calls the server when pressed', async () => {
    const { calls } = setup('EMPLOYEE', { ask: proposeStream })
    fireEvent.change(await screen.findByLabelText('Ask the assistant'), { target: { value: 'Mark build login as done' } })
    fireEvent.keyDown(screen.getByLabelText('Ask the assistant'), { key: 'Enter' })
    const card = await screen.findByRole('group', { name: 'Confirm this change' })
    expect(within(card).getByText(/Mark “Build login” as completed/)).toBeInTheDocument()
    expect(calls.some((c) => c.url.includes('/actions/'))).toBe(false)
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByText('Done', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('Done. Build login is now completed.')).toBeInTheDocument()
    expect(calls.filter((c) => c.url.endsWith('/assistant/actions/a1/confirm') && c.method === 'POST')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
  })

  it('cancelling leaves things as they were', async () => {
    const { calls } = setup('EMPLOYEE', { ask: proposeStream })
    fireEvent.change(await screen.findByLabelText('Ask the assistant'), { target: { value: 'Mark build login as done' } })
    fireEvent.keyDown(screen.getByLabelText('Ask the assistant'), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('group', { name: 'Confirm this change' })).getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Cancelled, nothing changed')).toBeInTheDocument()
    expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(false)
  })
})

describe('assistant markdown', () => {
  it('renders no HTML and keeps outside links as text', () => {
    render(<MemoryRouter><Markdown text={'<img src=x onerror=alert(1)> **bold** [ok](/projects/1) [bad](https://evil.example.com) [js](javascript:alert(1))'} /></MemoryRouter>)
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText(/<img src=x/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ok' })).toHaveAttribute('href', '/projects/1')
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'js' })).toBeNull()
  })
})
