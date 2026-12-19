import type { ReactNode } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router'
import type { OrgRole } from './types'
import { useAuth } from './AuthProvider'
import { Button } from '@/components/ui/button'

function Splash() {
  return (
    <div className="grid min-h-svh place-items-center" aria-busy="true">
      <div className="flex items-center gap-3 text-slate">
        <span className="size-2 animate-pulse rounded-full bg-signal" />Loading your workspace…
      </div>
    </div>
  )
}

function Unavailable() {
  const { reload } = useAuth()
  return (
    <div className="grid min-h-svh place-items-center px-6">
      <div className="max-w-sm space-y-3 text-center">
        <h1 className="text-lg font-semibold text-ink">Can't reach WorkTrace right now</h1>
        <p className="text-slate">The server didn't respond. Your session is still saved. Check that the API is running, then try again.</p>
        <Button onClick={() => reload()}>Try again</Button>
      </div>
    </div>
  )
}

/** Signed-in users only; remembers where they were going. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <Splash />
  if (status === 'unavailable') return <Unavailable />
  if (status === 'signed-out') return <Navigate to="/welcome" replace state={{ from: location.pathname + location.search }} />
  return children ?? <Outlet />
}

/** The main app needs an active organization; a founder without one is sent to create it. */
export function RequireOrg({ children }: { children?: ReactNode }) {
  const { me, activeOrg, logout } = useAuth()
  if (me && me.memberships.length === 0) return <Navigate to="/onboarding" replace />
  if (me && !activeOrg) {
    return (
      <div className="grid min-h-svh place-items-center px-6">
        <div className="max-w-sm space-y-3 text-center">
          <h1 className="text-lg font-semibold text-ink">Your access has been deactivated</h1>
          <p className="text-slate">An administrator deactivated your account in every organization you belong to. Contact them if you think this is a mistake.</p>
          <Button variant="secondary" onClick={() => logout()}>Sign out</Button>
        </div>
      </div>
    )
  }
  return children ?? <Outlet />
}

/**
 * Pages for some roles only (e.g. analytics for managers and admins). The server refuses the data anyway;
 * this shows a clear page instead of a broken one when someone follows an old link or types the address.
 */
export function RequireRole({ roles, children }: { roles: OrgRole[]; children: ReactNode }) {
  const { activeOrg } = useAuth()
  if (activeOrg && !roles.includes(activeOrg.role)) {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <h1 className="text-lg font-semibold text-ink">This page isn't part of your portal</h1>
        <p className="mt-2 text-slate">It's for {roles.includes('ORG_ADMIN') && roles.length === 1 ? 'organization admins' : 'managers and admins'}. Your dashboard has everything assigned to you.</p>
        <Button asChild className="mt-5"><Link to="/">Go to your dashboard</Link></Button>
      </div>
    )
  }
  return children
}

/** Sign-in pages bounce signed-in users into the app. */
export function PublicOnly({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <Splash />
  if (status === 'signed-in') return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/'} replace />
  return children ?? <Outlet />
}
