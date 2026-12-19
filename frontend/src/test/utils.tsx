import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router'
import { vi } from 'vitest'
import { ThemeProvider } from '@/app/theme/theme'
import { AuthProvider } from '@/app/auth/AuthProvider'

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown } | undefined

/** Stubs fetch: unmatched requests return 401, like a signed-out browser. */
export function mockFetch(handler: Handler = () => undefined) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const r = handler(url, init) ?? { status: 401, body: { code: 'AUTH_REQUIRED', detail: 'Sign in' } }
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

export function renderRoutes(routes: RouteObject[], path: string, wrap: (n: ReactNode) => ReactNode = (n) => n) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <ThemeProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider>{wrap(<RouterProvider router={router} />)}</AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  )
  return router
}
