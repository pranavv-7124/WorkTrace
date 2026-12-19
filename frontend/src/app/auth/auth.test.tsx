import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { PublicOnly, RequireAuth, RequireOrg } from './guards'
import { LoginPage } from '@/features/auth/LoginPage'
import { RegisterPage } from '@/features/auth/RegisterPage'
import { WelcomePage } from '@/features/auth/WelcomePage'
import { InvitePage } from '@/features/auth/InvitePage'
import { mockFetch, renderRoutes } from '@/test/utils'

const routes = [
  { element: <PublicOnly />, children: [
    { path: 'welcome', element: <WelcomePage /> },
    { path: 'login/:portal', element: <LoginPage /> },
    { path: 'register', element: <RegisterPage /> },
  ] },
  { path: 'invite/:token', element: <InvitePage /> },
  { element: <RequireAuth />, children: [
    { path: 'onboarding', element: <p>Onboarding</p> },
    { element: <RequireOrg><p>Workspace home</p></RequireOrg>, children: [{ path: '/', element: null }] },
  ] },
]

const me = (memberships: unknown[] = []) => ({ id: 'u1', email: 'om@example.com', displayName: 'Om Akolkar', isSuperAdmin: false, createdAt: '2026-12-11', memberships })
const org = (role: string, status = 'ACTIVE') => ({ organizationId: 'o1', name: 'Acme', slug: 'acme', isDemo: false, role, status, permissions: [] })

async function fillLogin(email = 'om@example.com', password = 'correct-horse-9') {
  fireEvent.change(await screen.findByLabelText('Work email'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
}

describe('Sign-in portals', () => {
  it('sends signed-out visitors to the portal choice: Admin, Manager and Employee', async () => {
    mockFetch()
    renderRoutes(routes, '/')
    expect(await screen.findByRole('heading', { name: 'Sign in to WorkTrace' })).toBeInTheDocument()
    for (const p of ['Admin', 'Manager', 'Employee']) expect(screen.getByRole('link', { name: new RegExp(`^${p} login`) })).toHaveAttribute('href', `/login/${p.toLowerCase()}`)
    expect(screen.getByRole('link', { name: 'Register your company' })).toBeInTheDocument()
  })

  it('each portal has its own login page with show/hide password and forgot password', async () => {
    mockFetch()
    renderRoutes(routes, '/login/manager')
    expect(await screen.findByRole('heading', { name: 'Manager sign in' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /show password/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Register your company' })).toBeNull() // no public sign-up for managers
  })

  it('validates the form before calling the server', async () => {
    const f = mockFetch()
    renderRoutes(routes, '/login/employee')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to the employee portal' }))
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
    expect(f.mock.calls.filter(([u]) => String(u).includes('/auth/login'))).toHaveLength(0)
  })

  it('sends the portal with the credentials and shows the server message when they are wrong', async () => {
    const f = mockFetch((url) => url.endsWith('/auth/login') ? { status: 401, body: { code: 'INVALID_CREDENTIALS', detail: 'Email or password is incorrect.' } } : undefined)
    renderRoutes(routes, '/login/admin')
    await fillLogin('om@example.com', 'wrong-password')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to the admin portal' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.')
    const call = f.mock.calls.find(([u]) => String(u).endsWith('/auth/login'))!
    expect(JSON.parse(String(call[1]!.body))).toEqual({ email: 'om@example.com', password: 'wrong-password', portal: 'admin' })
  })

  it('points to the right portal when the account belongs to another one', async () => {
    mockFetch((url) => url.endsWith('/auth/login') ? { status: 403, body: { code: 'PORTAL_MISMATCH', detail: "This account doesn't have admin access. Use the Employee login.", portals: ['employee'] } } : undefined)
    const router = renderRoutes(routes, '/login/admin')
    await fillLogin()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to the admin portal' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Use the Employee login.')
    fireEvent.click(screen.getByRole('link', { name: 'Open the Employee login' }))
    expect(router.state.location.pathname).toBe('/login/employee')
    expect(await screen.findByLabelText('Work email')).toHaveValue('om@example.com')
  })

  it('opens the organization the server chose for this portal', async () => {
    let signedIn = false
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) { signedIn = true; return { status: 200, body: { data: { accessToken: 't', expiresIn: 900, organizationId: 'o1' } } } }
      if (url.endsWith('/auth/me') && signedIn) return { status: 200, body: { data: me([org('EMPLOYEE')]) } }
      return undefined
    })
    renderRoutes(routes, '/login/employee')
    await fillLogin()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to the employee portal' }))
    expect(await screen.findByText('Workspace home')).toBeInTheDocument()
    expect(localStorage.getItem('wt-org')).toBe('o1')
  })

  it('a founder without a workspace is sent to set one up', async () => {
    let signedIn = false
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) { signedIn = true; return { status: 200, body: { data: { accessToken: 't', expiresIn: 900, organizationId: null } } } }
      if (url.endsWith('/auth/me') && signedIn) return { status: 200, body: { data: me() } }
      return undefined
    })
    renderRoutes(routes, '/login/admin')
    await fillLogin()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to the admin portal' }))
    await waitFor(() => expect(screen.getByText('Onboarding')).toBeInTheDocument())
  })

  it('someone deactivated everywhere sees why, not an empty app', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me([org('EMPLOYEE', 'DEACTIVATED')]) } }
      return undefined
    })
    renderRoutes(routes, '/')
    expect(await screen.findByRole('heading', { name: 'Your access has been deactivated' })).toBeInTheDocument()
  })
  it('restores a session from the refresh cookie and opens the workspace', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 200, body: { data: me([org('ORG_ADMIN')]) } }
      return undefined
    })
    renderRoutes(routes, '/')
    expect(await screen.findByText('Workspace home')).toBeInTheDocument()
  })

  it('company registration asks for the company and shows live password requirements', async () => {
    const f = mockFetch((url) => url.endsWith('/auth/register') ? { status: 409, body: { code: 'EMAIL_TAKEN', detail: 'Already registered', fieldErrors: [{ field: 'email', message: 'Already registered. Sign in instead.' }] } } : undefined)
    renderRoutes(routes, '/register')
    expect(await screen.findByRole('heading', { name: 'Register your company' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'abcdefghij1' } })
    expect(screen.getByRole('list', { name: 'Password requirements' }).querySelectorAll('.text-ok')).toHaveLength(3)
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Akolkar Labs' } })
    fireEvent.change(screen.getByLabelText('Your full name'), { target: { value: 'Om Akolkar' } })
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'om@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create company workspace' }))
    expect(await screen.findByText('Already registered. Sign in instead.')).toBeInTheDocument()
    const body = JSON.parse(String(f.mock.calls.find(([u]) => String(u).endsWith('/auth/register'))![1]!.body))
    expect(body).toMatchObject({ companyName: 'Akolkar Labs', displayName: 'Om Akolkar', email: 'om@example.com' })
  })
})

describe('Invitation activation', () => {
  const preview = { organizationName: 'Acme', email: 'saniya@acme.dev', displayName: 'Saniya Patel', role: 'EMPLOYEE', jobTitle: 'Frontend engineer', teamName: 'Platform', departmentName: 'Engineering', invitedBy: 'Om Akolkar', expiresAt: '2026-12-18T00:00:00Z', accountExists: false }

  it('a new person sets their own password, then lands in the workspace', async () => {
    let active = false
    const f = mockFetch((url) => {
      if (url.endsWith('/invitations/tok123')) return { status: 200, body: { data: preview } }
      if (url.endsWith('/auth/activate/tok123')) { active = true; return { status: 201, body: { data: { accessToken: 't', expiresIn: 900, organizationId: 'o1' } } } }
      if (url.endsWith('/auth/me') && active) return { status: 200, body: { data: me([org('EMPLOYEE')]) } }
      return undefined
    })
    renderRoutes(routes, '/invite/tok123')
    expect(await screen.findByRole('heading', { name: 'Join Acme' })).toBeInTheDocument()
    expect(screen.getByText(/Frontend engineer · Platform team · Engineering/)).toBeInTheDocument()
    expect(screen.getByLabelText('Work email')).toHaveValue('saniya@acme.dev')
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'saniya-pass-1' } })
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'different-1x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Activate account and sign in' }))
    expect(await screen.findByText("The passwords don't match.")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'saniya-pass-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Activate account and sign in' }))
    expect(await screen.findByText('Workspace home')).toBeInTheDocument()
    expect(JSON.parse(String(f.mock.calls.find(([u]) => String(u).endsWith('/auth/activate/tok123'))![1]!.body))).toEqual({ password: 'saniya-pass-1', displayName: 'Saniya Patel' })
  })

  it('someone who already has an account is asked to sign in through their portal', async () => {
    mockFetch((url) => url.endsWith('/invitations/tok9') ? { status: 200, body: { data: { ...preview, role: 'MANAGER', accountExists: true } } } : undefined)
    renderRoutes(routes, '/invite/tok9')
    expect(await screen.findByRole('link', { name: 'Sign in to join' })).toHaveAttribute('href', '/login/manager')
  })

  it('an expired link says so', async () => {
    mockFetch((url) => url.endsWith('/invitations/old') ? { status: 410, body: { code: 'INVITATION_CLOSED', detail: 'This invitation has expired or is no longer active. Ask whoever invited you for a new link.' } } : undefined)
    renderRoutes(routes, '/invite/old')
    expect(await screen.findByRole('alert')).toHaveTextContent('expired')
  })
})

describe('Resilience', () => {
  it('does not sign the user out when the server is busy', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/refresh')) return { status: 200, body: { data: { accessToken: 't', expiresIn: 900 } } }
      if (url.endsWith('/auth/me')) return { status: 429, body: { code: 'TOO_MANY_REQUESTS', detail: 'Slow down' } }
      return undefined
    })
    renderRoutes(routes, '/')
    expect(await screen.findByText("Can't reach WorkTrace right now")).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument()
  })
})
