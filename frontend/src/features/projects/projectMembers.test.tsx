import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { renderRoutes } from '@/test/utils'
import { ProjectMembers } from './ProjectMembers'

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function setup(role: 'MANAGER' | 'EMPLOYEE', canEdit: boolean) {
  let list: { memberId: string; name: string; jobTitle: string | null; status: string; addedAt: string }[] = [{ memberId: 'm2', name: 'Sam Sales', jobTitle: 'Account lead', status: 'ACTIVE', addedAt: '2026-12-19T00:00:00Z' }]
  const puts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 't', expiresIn: 900 } })
    if (url.endsWith('/auth/me')) return json(200, { data: { id: 'u1', email: 'm@x.dev', displayName: 'Maya', isSuperAdmin: false, createdAt: '2026-12-01', memberships: [{ organizationId: 'o1', name: 'N', slug: 'n', isDemo: false, role, status: 'ACTIVE', permissions: [] }] } })
    if (url.endsWith('/projects/p1/members') && init?.method === 'PUT') {
      const ids = JSON.parse(String(init.body)).memberIds as string[]; puts.push(ids)
      list = ids.map((id) => ({ memberId: id, name: id === 'm2' ? 'Sam Sales' : 'Eli Employee', jobTitle: null, status: 'ACTIVE', addedAt: '2026-12-19T00:00:00Z' }))
      return json(200, { data: list })
    }
    if (url.endsWith('/projects/p1/members')) return json(200, { data: list })
    if (url.endsWith('/organizations/o1/members')) return json(200, { data: [
      { id: 'm2', displayName: 'Sam Sales', status: 'ACTIVE', teams: [{ id: 't2', name: 'Field' }] },
      { id: 'm3', displayName: 'Eli Employee', status: 'ACTIVE', teams: [{ id: 't1', name: 'Platform' }] },
    ] })
    return json(200, { data: [] })
  }))
  renderRoutes([{ element: <AppShell />, children: [{ path: '/', element: <ProjectMembers projectId="p1" canEdit={canEdit} /> }] }], '/')
  return { puts }
}

afterEach(() => vi.unstubAllGlobals())

describe('Project members', () => {
  it('a manager adds and removes people', async () => {
    const { puts } = setup('MANAGER', true)
    expect(await screen.findByText('Sam Sales')).toBeInTheDocument()
    const select = await screen.findByLabelText('Add a person to this project')
    await waitFor(() => expect(screen.getByRole('option', { name: /Eli Employee/ })).toBeInTheDocument())
    expect(screen.queryByRole('option', { name: /Sam Sales/ })).toBeNull() // already on it
    fireEvent.change(select, { target: { value: 'm3' } })
    fireEvent.click(screen.getByRole('button', { name: /Add/ }))
    await waitFor(() => expect(puts).toEqual([['m2', 'm3']]))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Sam Sales from this project' }))
    await waitFor(() => expect(puts.at(-1)).toEqual(['m3']))
  })

  it('others see the list but cannot change it', async () => {
    setup('EMPLOYEE', false)
    expect(await screen.findByText('Sam Sales')).toBeInTheDocument()
    expect(screen.queryByLabelText('Add a person to this project')).toBeNull()
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
  })
})
