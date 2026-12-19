import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { API_BASE, getAccessToken, refreshSession } from '@/lib/api'
import { useOrgBase } from '@/features/workspace/api'

/** Queries a change signal never needs to refresh: settings, chat, service health and one-off lookups. */
const UNRELATED = new Set(['assistant', 'health', 'notification-prefs', 'notification-email', 'invite', 'document'])
const ONLY_NOTIFICATIONS = new Set(['notifications', 'notifications-unread'])

/** Refreshes what's on screen. Signals carry no data, so the refetch goes through the normal scoped API. */
export function refreshFor(qc: QueryClient, kinds: Set<string>) {
  const onlyNotes = [...kinds].every((k) => k === 'notifications')
  void qc.invalidateQueries({
    refetchType: 'active',
    predicate: (q) => {
      const key = String(q.queryKey[0])
      if (UNRELATED.has(key)) return false
      return onlyNotes ? ONLY_NOTIFICATIONS.has(key) : true
    },
  })
}

/**
 * Keeps one server-sent event stream open for the active organization and refreshes the visible data
 * when something changes. Reconnects with backoff, and with a fresh access token when the stream ends.
 */
export function useLiveUpdates() {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  useEffect(() => {
    if (!orgId) return
    const ctrl = new AbortController()
    let attempt = 0
    let connectedBefore = false
    let pending = new Set<string>()
    let flush: ReturnType<typeof setTimeout> | null = null
    const queue = (kind: string) => {
      pending.add(kind)
      if (flush) return
      flush = setTimeout(() => { const k = pending; pending = new Set(); flush = null; refreshFor(qc, k) }, 500)
    }
    const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); ctrl.signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })

    async function connect(): Promise<void> {
      while (!ctrl.signal.aborted) {
        try {
          let res = await fetch(`${API_BASE}${base}/events`, { credentials: 'include', signal: ctrl.signal, headers: getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {} })
          if (res.status === 401 && (await refreshSession())) {
            res = await fetch(`${API_BASE}${base}/events`, { credentials: 'include', signal: ctrl.signal, headers: { Authorization: `Bearer ${getAccessToken()}` } })
          }
          if (res.status === 204 || res.status === 401 || res.status === 403 || res.status === 404) return // live updates off, signed out, or no longer a member: stop
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          if (!res.headers.get('content-type')?.includes('text/event-stream')) return // not a live-update server
          const reader = res.body.getReader()
          const dec = new TextDecoder()
          let buf = ''
          let renew = false
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += dec.decode(value, { stream: true })
            let i: number
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2)
              const event = block.match(/^event: (.+)$/m)?.[1]
              const raw = block.match(/^data: (.+)$/m)?.[1]
              if (event === 'ready') {
                attempt = 0
                // Catch up on anything missed while disconnected (not on the very first connection).
                if (connectedBefore) queue('reconnected')
                connectedBefore = true
              } else if (event === 'reconnect') {
                renew = true
              } else if (event === 'change' && raw) {
                try { queue((JSON.parse(raw) as { kind: string }).kind) } catch { /* ignore */ }
              }
            }
          }
          // The server ends the stream before the access token expires: renew it and reconnect straight away.
          // Any other end (a restart, a proxy timeout) reconnects after a short pause.
          if (renew) await refreshSession(); else await sleep(1000)
        } catch {
          if (ctrl.signal.aborted) return
          attempt++
          await sleep(Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)))
        }
      }
    }
    void connect()
    return () => { ctrl.abort(); if (flush) clearTimeout(flush) }
  }, [orgId, base, qc])
}
