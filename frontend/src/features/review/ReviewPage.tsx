import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { CheckCircle2, ClipboardCheck, X } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { Select } from '@/components/ui/form'
import { Alert } from '@/components/ui/form'
import { useAuth } from '@/app/auth/AuthProvider'
import { atLeast } from '@/app/auth/types'
import { cn } from '@/lib/utils'
import { fmtDate } from '@/lib/format'
import { useProjects, type ItemType } from '@/features/workspace/api'
import { useReviewList, type ReviewItem } from '@/features/workspace/work'
import { itemMeta, typeOrder } from '@/features/extraction/itemMeta'
import { Kbd } from '@/app/CommandPalette'
import { ReviewPanel } from './ReviewPanel'

const tabs = [
  { id: 'PENDING', label: 'To review' }, { id: 'AMBIGUOUS', label: 'Ambiguous' },
  { id: 'CONFIRMED', label: 'Confirmed' }, { id: 'REJECTED', label: 'Rejected' }, { id: 'MERGED', label: 'Merged' },
] as const

export function ReviewPage() {
  const { activeOrg } = useAuth()
  const canReview = atLeast(activeOrg?.role, 'TEAM_LEAD')
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? 'PENDING'
  const meetingId = params.get('meetingId') ?? undefined
  const [type, setType] = useState<ItemType | ''>('')
  const [projectId, setProjectId] = useState('')
  const list = useReviewList({ status, type: type || undefined, projectId: projectId || undefined, meetingId }, canReview)
  const projects = useProjects()
  const items = list.data?.items ?? []
  const [selected, setSelected] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  // Keep a valid selection; after an action the next item is selected automatically.
  useEffect(() => { if (items.length && !items.some((i) => i.id === selected)) setSelected(items[0].id) }, [items, selected])
  const groups = useMemo(() => {
    const g = new Map<string, { title: string; date: string; items: ReviewItem[] }>()
    for (const i of items) {
      const k = i.meetingId
      if (!g.has(k)) g.set(k, { title: i.meetingTitle, date: i.meetingDate, items: [] })
      g.get(k)!.items.push(i)
    }
    return [...g.values()]
  }, [items])

  // J / K to move through the queue
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.metaKey || e.ctrlKey) return
      const idx = items.findIndex((i) => i.id === selected)
      if (e.key === 'j' && idx < items.length - 1) { e.preventDefault(); setSelected(items[idx + 1].id) }
      if (e.key === 'k' && idx > 0) { e.preventDefault(); setSelected(items[idx - 1].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [items, selected])

  const onDone = (message: string) => {
    const idx = items.findIndex((i) => i.id === selected)
    const next = items[idx + 1] ?? items[idx - 1]
    setFlash(message)
    setSelected(next && next.id !== selected ? next.id : null)
    window.setTimeout(() => setFlash(null), 2200)
  }

  if (!canReview) {
    return (
      <div className="space-y-6">
        <PageHeader title="Review center" description="AI suggestions waiting for a person to confirm, correct or reject." />
        <EmptyState icon={ClipboardCheck} title="Reviewing needs the team lead role">Team leads, managers and admins confirm suggestions. Confirmed commitments assigned to you appear in My commitments.</EmptyState>
      </div>
    )
  }

  const counts = list.data?.counts ?? {}
  return (
    <div className="space-y-5">
      <PageHeader title="Review center" description="Nothing the AI suggests becomes a record until someone here confirms it."
        actions={<span className="hidden items-center gap-1.5 text-xs text-mist lg:flex"><Kbd>J</Kbd><Kbd>K</Kbd> move · <Kbd>C</Kbd> confirm · <Kbd>R</Kbd> reject · <Kbd>A</Kbd> ambiguous · <Kbd>E</Kbd> edit</span>} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-rule [scrollbar-width:none]">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={status === t.id}
              onClick={() => { const p = new URLSearchParams(params); p.set('status', t.id); setParams(p, { replace: true }) }}
              className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 pb-2 pt-1 text-[13.5px]', status === t.id ? 'border-signal font-medium text-ink' : 'border-transparent text-slate hover:text-ink')}>
              {t.label} {!!counts[t.id] && <span className={cn('ml-1 rounded-full px-1.5 text-xs', t.id === 'PENDING' ? 'bg-signal text-on-ink' : 'bg-paper text-slate')}>{counts[t.id]}</span>}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Select aria-label="Type" className="h-8 w-auto text-[13px]" value={type} onChange={(e) => setType(e.target.value as ItemType | '')}>
            <option value="">All types</option>{typeOrder.map((t) => <option key={t} value={t}>{itemMeta[t].plural}</option>)}
          </Select>
          <Select aria-label="Project" className="h-8 w-auto text-[13px]" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All projects</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </div>
      </div>

      {meetingId && items[0] && (
        <div className="flex items-center gap-2 text-[13px] text-slate">Showing one meeting: <span className="font-medium text-ink">{items[0].meetingTitle}</span>
          <button onClick={() => { const p = new URLSearchParams(params); p.delete('meetingId'); setParams(p) }} className="flex items-center gap-1 text-signal hover:underline"><X className="size-3" />Show all</button></div>
      )}
      {flash && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 animate-[wt-pop_140ms_ease-out]"><div className="flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-[13px] text-on-ink shadow-lg"><CheckCircle2 className="size-4" />{flash}</div></div>}

      {list.isError ? <Alert>{(list.error as Error).message}</Alert> : !items.length && !list.isPending ? (
        <EmptyState icon={status === 'PENDING' ? CheckCircle2 : ClipboardCheck} title={status === 'PENDING' ? 'All caught up' : `Nothing ${tabs.find((t) => t.id === status)?.label.toLowerCase()}`}>
          {status === 'PENDING' ? 'New suggestions appear here after a meeting transcript is processed.' : 'Suggestions you review will be listed here.'}
        </EmptyState>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <nav aria-label="Suggestions" className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100svh-7rem)] lg:overflow-y-auto lg:pr-1">
            {groups.map((g) => (
              <div key={g.title + g.date}>
                <p className="mb-1.5 px-1 text-xs text-mist"><span className="font-medium text-slate">{g.title}</span> · {fmtDate(g.date)}</p>
                <ul className="space-y-1">
                  {g.items.map((i) => {
                    const m = itemMeta[i.type]; const Icon = m.icon
                    return (
                      <li key={i.id}>
                        <button onClick={() => setSelected(i.id)} aria-current={selected === i.id}
                          className={cn('w-full rounded-md border px-3 py-2 text-left transition-colors', selected === i.id ? 'border-signal bg-signal-wash' : 'border-transparent hover:bg-surface')}>
                          <span className="flex items-center gap-2 text-[13.5px] font-medium text-ink"><Icon className="size-3.5 shrink-0 text-mist" /><span className="truncate">{i.description}</span></span>
                          <span className="mt-0.5 flex gap-2 pl-5 text-xs text-mist">
                            <span>{m.label}</span>
                            <span>· {i.ownerName ?? i.ownerText ?? (i.type.endsWith('COMMITMENT') ? <span className="text-warn">no owner</span> : '—')}</span>
                            {i.deadlineExpression && <span>· “{i.deadlineExpression}”</span>}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="min-w-0">{selected && <ReviewPanel key={selected} itemId={selected} siblings={items} onDone={onDone} />}</div>
        </div>
      )}
    </div>
  )
}
