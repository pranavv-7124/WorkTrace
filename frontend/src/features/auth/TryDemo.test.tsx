import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { PublicOnly, RequireAuth, RequireOrg } from '@/app/auth/guards'
import { WelcomePage } from './WelcomePage'
import { mockFetch, renderRoutes } from '@/test/utils'

const routes = [
  { element: <PublicOnly />, children: [{ path: 'welcome', element: <WelcomePage /> }] },
  { element: <RequireAuth />, children: [{ element: <RequireOrg><p>Workspace home</p></RequireOrg>, children: [{ path: '/', element: null }] }] },
]
const personas = { admin: { name: 'Aditi Verma', title: 'Head of operations' }, manager: { name: 'Neha Kapoor', title: 'Engineering manager' }, employee: { name: 'Arjun Rao', title: 'Backend engineer' } }

describe('Try the demo', () => {
  it('is hidden unless the server offers the public demo', async () => {
    mockFetch((url) => (url.endsWith('/auth/demo') ? { status: 200, body: { data: { available: false, personas } } } : undefined))
    renderRoutes(routes, '/welcome')
    expect(await screen.findByRole('heading', { name: 'Sign in to WorkTrace' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Try the demo' })).not.toBeInTheDocument())
  })

  it('opens the chosen portal of the sample company without an account', async () => {
    let signedIn = false
    const calls: { url: string; body: unknown }[] = []
    mockFetch((url, init) => {
      if (url.endsWith('/auth/demo') && init?.method === 'POST') { calls.push({ url, body: JSON.parse(String(init.body)) }); signedIn = true; return { status: 200, body: { data: { accessToken: 't', expiresIn: 900, organizationId: 'o1' } } } }
      if (url.endsWith('/auth/demo')) return { status: 200, body: { data: { available: true, personas } } }
      if (url.endsWith('/auth/me') && signedIn) return { status: 200, body: { data: { id: 'u1', email: 'neha.x@demo.invalid', displayName: 'Neha Kapoor', isSuperAdmin: false, createdAt: '2026-12-19', memberships: [{ organizationId: 'o1', name: 'Northwind Labs (demo)', slug: 'public-demo', isDemo: true, role: 'MANAGER', status: 'ACTIVE', permissions: [] }] } } }
      return undefined
    })
    renderRoutes(routes, '/welcome')
    expect(await screen.findByRole('heading', { name: 'Try the demo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /As admin.*Aditi Verma, Head of operations/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /As manager.*Neha Kapoor/ }))
    expect(await screen.findByText('Workspace home')).toBeInTheDocument()
    expect(calls).toEqual([{ url: expect.stringContaining('/auth/demo'), body: { portal: 'manager' } }])
  })

  it('explains a failure and lets the visitor try again', async () => {
    mockFetch((url, init) => {
      if (url.endsWith('/auth/demo') && init?.method === 'POST') return { status: 503, body: { code: 'DEMO_UNAVAILABLE', detail: 'The demo is being prepared. Try again in a minute.' } }
      if (url.endsWith('/auth/demo')) return { status: 200, body: { data: { available: true, personas } } }
      return undefined
    })
    renderRoutes(routes, '/welcome')
    fireEvent.click(await screen.findByRole('button', { name: /As employee/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The demo is being prepared')
    expect(screen.getByRole('button', { name: /As employee/ })).toBeEnabled()
  })
})
