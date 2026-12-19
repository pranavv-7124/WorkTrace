import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { AppShell } from '@/app/AppShell'
import { OnboardingPage } from '@/features/onboarding/OnboardingPage'
import { mockFetch, renderRoutes } from '@/test/utils'

const demoOrg = { organizationId: 'd1', name: 'Northwind Labs (demo)', slug: 'demo', isDemo: true, role: 'ORG_ADMIN' }
const me = (memberships: unknown[]) => ({ id: 'u1', email: 'om@example.com', displayName: 'Om Akolkar', isSuperAdmin: false, createdAt: '2026-12-11', memberships })
const routes = [
  { path: '/onboarding', element: <OnboardingPage /> },
  { element: <AppShell />, children: [{ path: '/', element: <h1>Overview page</h1> }] },
]

describe('Demo workspace', () => {
  it('builds a demo from onboarding and opens it with a banner', async () => {
    let created = false
    const fetch = mockFetch((url, init) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me(created ? [demoOrg] : []) } }
      if (url.endsWith('/organizations/demo') && init?.method === 'POST') { created = true; return { status: 201, body: { data: { organizationId: 'd1', name: demoOrg.name } } } }
      return { status: 200, body: { data: [] } }
    })
    const router = renderRoutes(routes, '/onboarding')
    fireEvent.click(await screen.findByRole('button', { name: /Explore a demo workspace/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(await screen.findByText(/You're in a demo workspace/)).toBeInTheDocument()
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/organizations/demo'))).toBe(true)
  })

  it('shows the reason when the demo cannot be built', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me([]) } }
      if (url.endsWith('/organizations/demo')) return { status: 503, body: { code: 'WORKER_UNAVAILABLE', detail: "The AI service didn't process the sample meetings." } }
      return undefined
    })
    renderRoutes(routes, '/onboarding')
    fireEvent.click(await screen.findByRole('button', { name: /Explore a demo workspace/ }))
    expect(await screen.findByText(/didn't process the sample meetings/)).toBeInTheDocument()
  })

  it('asks before deleting the demo', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me([demoOrg]) } }
      return { status: 200, body: { data: [] } }
    })
    renderRoutes(routes, '/')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete demo' }))
    expect(screen.getByText('Delete the demo and everything in it?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeInTheDocument()
  })

  it('the shared public demo can be left but not deleted', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me([{ ...demoOrg, slug: 'public-demo' }]) } }
      return { status: 200, body: { data: [] } }
    })
    renderRoutes(routes, '/')
    expect(await screen.findByText(/You're in the shared demo/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete demo/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Leave the demo' })).toBeInTheDocument()
  })
})
