import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, ApiError, refreshSession, setAccessToken, setSessionLostHandler } from '@/lib/api'
import type { Me, Membership, Portal } from './types'

type Status = 'loading' | 'signed-out' | 'signed-in' | 'unavailable'
export interface RegisterInput { email: string; password: string; displayName: string; companyName: string; industry?: string; sizeBand?: string }
interface SessionResponse { accessToken: string; organizationId?: string | null }

interface AuthState {
  status: Status
  me: Me | null
  activeOrg: Membership | null
  setActiveOrg: (id: string) => void
  login: (email: string, password: string, portal: Portal) => Promise<void>
  register: (input: RegisterInput) => Promise<void>
  activate: (token: string, password: string, displayName?: string) => Promise<void>
  tryDemo: (portal: Portal) => Promise<void>
  logout: () => Promise<void>
  reload: () => Promise<Me | null>
}

const AuthContext = createContext<AuthState | null>(null)
const ORG_KEY = 'wt-org'
const readOrg = () => { try { return localStorage.getItem(ORG_KEY) } catch { return null } }
const saveOrg = (id: string) => { try { localStorage.setItem(ORG_KEY, id) } catch { /* ignore */ } }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [orgId, setOrgId] = useState<string | null>(readOrg)
  const qc = useQueryClient()

  const reload = useCallback(async () => {
    try {
      const data = await api<Me>('/auth/me')
      setMe(data); setStatus('signed-in')
      return data
    } catch (e) {
      // Only an authentication failure ends the session; a busy or unreachable server must not sign people out.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { setMe(null); setStatus('signed-out') }
      else setStatus((s) => (s === 'signed-in' ? s : 'unavailable'))
      return null
    }
  }, [])

  // Restore the session from the refresh cookie on first load.
  useEffect(() => {
    setSessionLostHandler(() => { setAccessToken(null); setMe(null); setStatus('signed-out') })
    refreshSession().then((t) => { if (t) void reload(); else setStatus('signed-out') })
  }, [reload])

  // The server says which organization this sign-in opens (the one matching the portal used).
  const startSession = useCallback(async (r: SessionResponse) => {
    setAccessToken(r.accessToken)
    if (r.organizationId) { setOrgId(r.organizationId); saveOrg(r.organizationId) }
    qc.clear()
    await reload()
  }, [qc, reload])

  const login = useCallback(async (email: string, password: string, portal: Portal) => {
    await startSession(await api<SessionResponse>('/auth/login', { method: 'POST', json: { email, password, portal } }))
  }, [startSession])

  const register = useCallback(async (input: RegisterInput) => {
    await startSession(await api<SessionResponse>('/auth/register', { method: 'POST', json: input }))
  }, [startSession])

  const activate = useCallback(async (token: string, password: string, displayName?: string) => {
    await startSession(await api<SessionResponse>(`/auth/activate/${token}`, { method: 'POST', json: { password, ...(displayName ? { displayName } : {}) } }))
  }, [startSession])

  // The shared sample company (only where the server offers it): no account, signs in as its fictional person.
  const tryDemo = useCallback(async (portal: Portal) => {
    await startSession(await api<SessionResponse>('/auth/demo', { method: 'POST', json: { portal } }))
  }, [startSession])

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined)
    setAccessToken(null); setMe(null); setStatus('signed-out'); qc.clear()
  }, [qc])

  const setActiveOrg = useCallback((id: string) => { setOrgId(id); saveOrg(id); qc.invalidateQueries() }, [qc])

  const activeOrg = useMemo(() => {
    // Deactivated memberships stay listed for messaging but can't be opened.
    const list = (me?.memberships ?? []).filter((m) => m.status !== 'DEACTIVATED')
    return list.find((m) => m.organizationId === orgId) ?? list[0] ?? null
  }, [me, orgId])

  const value = useMemo(() => ({ status, me, activeOrg, setActiveOrg, login, register, activate, tryDemo, logout, reload }),
    [status, me, activeOrg, setActiveOrg, login, register, activate, tryDemo, logout, reload])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
