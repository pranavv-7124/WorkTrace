import { useQuery } from '@tanstack/react-query'
import { apiGet } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Health { status: 'UP' | 'DEGRADED' | 'DOWN'; components?: Record<string, { status: string; detail?: string }> }

function useHealth(key: string, fetcher: () => Promise<Health>) {
  return useQuery({ queryKey: ['health', key], queryFn: fetcher, refetchInterval: 15_000, retry: false })
}

function Dot({ state }: { state: 'up' | 'degraded' | 'down' | 'checking' }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 rounded-full', {
        'bg-ok': state === 'up',
        'bg-warn': state === 'degraded',
        'bg-danger': state === 'down',
        'bg-rule-strong': state === 'checking',
      })}
    />
  )
}

function toState(q: { isPending: boolean; isError: boolean; data?: Health }) {
  if (q.isPending) return 'checking' as const
  if (q.isError || !q.data) return 'down' as const
  return q.data.status === 'UP' ? ('up' as const) : q.data.status === 'DEGRADED' ? ('degraded' as const) : ('down' as const)
}

const label = { up: 'Running', degraded: 'Limited', down: 'Unreachable', checking: 'Checking' }

/** Live connectivity to the backend API, database and AI service. Real checks, polled every 15 s. */
export function ServiceStatus() {
  const api = useHealth('api', () => apiGet<Health>('/health'))
  const ai = useHealth('ai', async () => {
    const r = await fetch('/ai/health')
    if (!r.ok) throw new Error('AI service unreachable')
    return r.json()
  })
  const db = api.data?.components?.database
  const llm = ai.data?.components?.llm

  const rows = [
    { name: 'API', state: toState(api) },
    { name: 'Database', state: api.isPending ? 'checking' : db?.status === 'UP' ? 'up' : 'down' },
    { name: 'AI service', state: toState(ai) },
  ] as const

  return (
    <div className="space-y-1.5 text-xs">
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-2">
          <span className="text-slate">{r.name}</span>
          <span className="flex items-center gap-1.5 text-mist">
            <Dot state={r.state} />
            {label[r.state]}
          </span>
        </div>
      ))}
      {llm && llm.status !== 'UP' && (
        <p className="pt-1 leading-snug text-mist">{llm.detail ?? 'Language model offline. Manual entry still works.'}</p>
      )}
    </div>
  )
}
