import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { AlertCircle, Ban, Check, CircleCheck, Clock, Copy, FileText, FolderKanban, Gavel, CalendarClock, ListChecks, RotateCcw, SendHorizontal, ShieldCheck, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Markdown } from './Markdown'
import { useWelcome, type ChatMessage, type ProposedAction, type Reference } from './api'
import type { useChat } from './useChat'

const refIcon = { commitment: ListChecks, project: FolderKanban, decision: Gavel, meeting: CalendarClock, page: FileText } as const

function References({ refs, onNavigate }: { refs: Reference[]; onNavigate?: () => void }) {
  if (!refs.length) return null
  return (
    <div className="mt-3 border-t border-rule pt-2.5">
      <p className="mb-1.5 text-[12px] text-mist">Sources</p>
      <ul className="flex flex-wrap gap-1.5">
        {refs.slice(0, 12).map((r) => {
          const Icon = refIcon[r.type] ?? FileText
          return (
            <li key={`${r.type}-${r.url}`}>
              <Link to={r.url} onClick={onNavigate} className="inline-flex max-w-[240px] items-center gap-1.5 rounded-md border border-rule bg-paper px-2 py-1 text-[12px] text-slate transition-colors hover:border-rule-strong hover:text-ink">
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{r.title}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const OUTCOME: Record<Exclude<ProposedAction['status'], 'PROPOSED'>, { label: string; icon: typeof Check; tone: string }> = {
  EXECUTED: { label: 'Done', icon: CircleCheck, tone: 'text-ok' },
  CANCELLED: { label: 'Cancelled, nothing changed', icon: Ban, tone: 'text-slate' },
  EXPIRED: { label: 'Expired, nothing changed. Ask again for a fresh request.', icon: Clock, tone: 'text-slate' },
  FAILED: { label: "Couldn't be done", icon: AlertCircle, tone: 'text-danger' },
}

/** A change the assistant proposed. Nothing happens until the person presses Confirm. */
function ActionCard({ a, onDecide }: { a: ProposedAction; onDecide: (a: ProposedAction, c: 'confirm' | 'cancel') => Promise<void> }) {
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null)
  const expired = a.status === 'PROPOSED' && new Date(a.expiresAt).getTime() < Date.now()
  const status = expired ? 'EXPIRED' : a.status
  const go = async (c: 'confirm' | 'cancel') => { setBusy(c); try { await onDecide(a, c) } finally { setBusy(null) } }
  if (status !== 'PROPOSED') {
    const o = OUTCOME[status]
    return (
      <p className={cn('mt-3 flex items-start gap-1.5 rounded-md border border-rule bg-paper px-3 py-2 text-[13px]', o.tone)} role="status">
        <o.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{o.label}{status === 'FAILED' && a.result ? `: ${a.result}` : ''}</span>
      </p>
    )
  }
  return (
    <div className="mt-3 rounded-md border border-signal/40 bg-signal-wash px-3 py-2.5" role="group" aria-label="Confirm this change">
      <p className="text-[13px] font-medium text-ink">{a.summary}</p>
      <div className="mt-2.5 flex gap-2">
        <button type="button" disabled={!!busy} onClick={() => void go('confirm')} className="rounded-md bg-signal px-3 py-1.5 text-[13px] font-medium text-white hover:bg-signal-hover disabled:opacity-50">
          {busy === 'confirm' ? 'Working…' : 'Confirm'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void go('cancel')} className="rounded-md border border-rule-strong bg-surface px-3 py-1.5 text-[13px] font-medium text-ink-soft hover:bg-paper disabled:opacity-50">
          Cancel
        </button>
      </div>
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" aria-label={done ? 'Copied' : 'Copy answer'} title="Copy answer"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}
      className="grid size-7 place-items-center rounded-md text-mist transition-colors hover:bg-paper hover:text-ink">
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  )
}

function Bubble({ m, stage, onRetry, onNavigate, onDecide }: { m: ChatMessage; stage: string | null; onRetry: (id: string) => void; onNavigate?: () => void; onDecide: (a: ProposedAction, c: 'confirm' | 'cancel') => Promise<void> }) {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-signal px-3.5 py-2 text-[14px] leading-relaxed text-white">{m.content}</p>
      </div>
    )
  }
  const writer = m.composer && m.composer !== 'verified' ? 'Written by the AI model from verified records' : 'Verified answer from your workspace data'
  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-signal-wash text-signal" aria-hidden><Sparkles className="size-3.5" /></span>
      <div className={cn('min-w-0 max-w-[92%] flex-1 rounded-lg rounded-tl-sm border px-3.5 py-2.5', m.failed ? 'border-danger/30 bg-danger-wash' : 'border-rule bg-surface')}>
        {m.pending && !m.content ? (
          <p className="flex items-center gap-2 text-[13px] text-slate" role="status">
            <span className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-pulse rounded-full bg-mist" style={{ animationDelay: `${i * 150}ms` }} />)}</span>
            {stage ?? 'Thinking'}…
          </p>
        ) : m.failed ? (
          <div className="flex items-start gap-2 text-[14px] text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="flex-1">
              <p>{m.content}</p>
              <button type="button" onClick={() => onRetry(m.id)} className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-danger/30 bg-surface px-2.5 py-1 text-[13px] font-medium text-danger hover:bg-paper">
                <RotateCcw className="size-3.5" aria-hidden /> Try again
              </button>
            </div>
          </div>
        ) : (
          <>
            <Markdown text={m.content} />
            {m.actions?.map((a) => <ActionCard key={a.id} a={a} onDecide={onDecide} />)}
            <References refs={m.references} onNavigate={onNavigate} />
            {!m.pending && (
              <div className="mt-2 flex items-center gap-1 text-[12px] text-mist">
                <ShieldCheck className="size-3.5" aria-hidden />
                <span className="flex-1">{m.note ?? writer}</span>
                <CopyButton text={m.content} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export function Welcome({ onPick, compact }: { onPick: (q: string) => void; compact?: boolean }) {
  const { data, isLoading } = useWelcome()
  return (
    <div className={cn('mx-auto flex max-w-xl flex-col', compact ? 'py-2' : 'py-10')}>
      <span className="grid size-10 place-items-center rounded-full bg-signal-wash text-signal" aria-hidden><Sparkles className="size-5" /></span>
      <p className={cn('mt-4 text-ink', compact ? 'text-[15px]' : 'font-serif text-xl')}>{isLoading ? 'Loading…' : data?.welcome}</p>
      {data && !data.writer.available && (
        <p className="mt-2 text-[13px] text-slate">The AI model is offline, so answers come straight from your verified workspace data.</p>
      )}
      {data && data.suggestions.length > 0 && (
        <>
          <p className="mt-6 text-[13px] text-mist">Try asking</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {data.suggestions.slice(0, compact ? 4 : 8).map((s) => (
              <li key={s}>
                <button type="button" onClick={() => onPick(s)} className="w-full rounded-md border border-rule bg-surface px-3 py-2 text-left text-[14px] text-ink-soft transition-colors hover:border-signal/40 hover:bg-signal-wash hover:text-ink">{s}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

export function Composer({ onSend, disabled, autoFocus }: { onSend: (t: string) => void; disabled: boolean; autoFocus?: boolean }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (autoFocus) ref.current?.focus() }, [autoFocus])
  useEffect(() => {
    const el = ref.current; if (!el) return
    el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])
  const submit = () => { if (!text.trim() || disabled) return; onSend(text); setText('') }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }} className="flex items-end gap-2 rounded-lg border border-rule-strong bg-surface p-1.5 focus-within:border-signal focus-within:ring-2 focus-within:ring-signal/20">
      <label htmlFor="assistant-input" className="sr-only">Ask the assistant</label>
      <textarea id="assistant-input" ref={ref} rows={1} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
        placeholder="Ask about your work, deadlines or how to do something…"
        className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[14px] text-ink outline-none placeholder:text-mist" />
      <button type="submit" disabled={disabled || !text.trim()} aria-label="Send"
        className="grid size-9 shrink-0 place-items-center rounded-md bg-signal text-white transition-colors hover:bg-signal-hover disabled:opacity-40">
        <SendHorizontal className="size-4" />
      </button>
    </form>
  )
}

/** The message list and input, shared by the full page and the floating panel. */
export function ChatThread({ chat, compact, onNavigate }: { chat: ReturnType<typeof useChat>; compact?: boolean; onNavigate?: () => void }) {
  const end = useRef<HTMLDivElement>(null)
  const last = chat.messages[chat.messages.length - 1]
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [chat.messages.length, last?.content])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn('min-h-0 flex-1 overflow-y-auto', compact ? 'px-3 py-3' : 'px-1 py-4')} aria-live="polite">
        {chat.loading ? <p className="py-10 text-center text-[13px] text-mist">Loading conversation…</p>
          : chat.messages.length === 0 ? (
            <>
              {chat.loadError && <p className="mb-3 rounded-md bg-warn-wash px-3 py-2 text-[13px] text-warn">{chat.loadError}</p>}
              <Welcome compact={compact} onPick={(q) => void chat.send(q)} />
            </>
          ) : (
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              {chat.messages.map((m) => <Bubble key={m.id} m={m} stage={chat.stage} onRetry={chat.retry} onNavigate={onNavigate} onDecide={chat.decide} />)}
            </div>
          )}
        <div ref={end} />
      </div>
      <div className={cn('mx-auto w-full max-w-3xl', compact ? 'px-3 pb-3' : 'pb-1')}>
        <Composer onSend={(t) => void chat.send(t)} disabled={chat.sending} autoFocus={compact} />
        <p className="mt-1.5 text-center text-[11px] text-mist">Answers use only records you can access. Check the sources before acting.</p>
      </div>
    </div>
  )
}
