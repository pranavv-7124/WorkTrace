import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { MessageSquarePlus, PanelLeft, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { ChatThread } from './Chat'
import { useConversationActions, useConversations } from './api'
import { useChat } from './useChat'

const when = (iso: string) => {
  const d = new Date(iso); const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days < 1 && d.getDate() === new Date().getDate()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function History({ activeId, onOpen, onNew, onClose }: { activeId: string | null; onOpen: (id: string) => void; onNew: () => void; onClose?: () => void }) {
  const { data, isLoading } = useConversations()
  const { remove, clear } = useConversationActions()
  const [confirmClear, setConfirmClear] = useState(false)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 pb-3">
        <Button className="flex-1" size="sm" onClick={onNew}><MessageSquarePlus /> New conversation</Button>
        {onClose && <button type="button" aria-label="Close history" onClick={onClose} className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper"><X className="size-4" /></button>}
      </div>
      <p className="px-1 pb-1.5 text-[12px] text-mist">History</p>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto" aria-label="Conversations">
        {isLoading && <li className="px-2 py-2 text-[13px] text-mist">Loading…</li>}
        {data?.length === 0 && <li className="px-2 py-2 text-[13px] text-mist">Your conversations will appear here.</li>}
        {data?.map((c) => (
          <li key={c.id} className="group relative">
            <button type="button" onClick={() => onOpen(c.id)} aria-current={c.id === activeId ? 'true' : undefined}
              className={cn('w-full rounded-md py-2 pl-2.5 pr-9 text-left transition-colors', c.id === activeId ? 'bg-signal-wash text-ink' : 'text-ink-soft hover:bg-paper')}>
              <span className="block truncate text-[13px]">{c.title}</span>
              <span className="block text-[11px] text-mist">{when(c.updatedAt)}</span>
            </button>
            <button type="button" aria-label={`Delete “${c.title}”`} onClick={() => remove.mutate(c.id, { onSuccess: () => { if (c.id === activeId) onNew() } })}
              className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-mist opacity-0 transition-opacity hover:bg-surface hover:text-danger focus:opacity-100 group-hover:opacity-100">
              <Trash2 className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {!!data?.length && (
        <button type="button" onClick={() => setConfirmClear(true)} className="mt-2 rounded-md px-2 py-1.5 text-left text-[13px] text-slate hover:bg-paper hover:text-danger">Clear all conversations</button>
      )}
      <p className="mt-2 px-1 text-[11px] leading-snug text-mist">Only you can see your conversations. They're removed after 90 days without activity.</p>
      <Dialog open={confirmClear} onOpenChange={setConfirmClear} title="Clear all conversations?" description="Every conversation you've had with the assistant in this organization will be deleted. This can't be undone."
        footer={<>
          <Button variant="secondary" onClick={() => setConfirmClear(false)}>Cancel</Button>
          <Button variant="danger" disabled={clear.isPending} onClick={() => clear.mutate(undefined, { onSuccess: () => { setConfirmClear(false); onNew() } })}>Clear all</Button>
        </>}>
        <p className="text-[14px] text-slate">Your workspace data isn't affected, only the chat history.</p>
      </Dialog>
    </div>
  )
}

export function AssistantPage() {
  const [params, setParams] = useSearchParams()
  const chat = useChat(params.get('c'))
  const [historyOpen, setHistoryOpen] = useState(false)
  const openConv = (id: string | null) => {
    setHistoryOpen(false)
    setParams(id ? { c: id } : {}, { replace: true })
    void chat.open(id)
  }
  return (
    <div className="-my-4 flex h-[calc(100dvh-8.5rem)] min-h-[480px] gap-6">
      <aside className="hidden w-60 shrink-0 border-r border-rule pr-4 lg:block">
        <History activeId={chat.conversationId} onOpen={openConv} onNew={() => openConv(null)} />
      </aside>
      {historyOpen && (
        <div className="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Conversation history">
          <div className="absolute inset-0 bg-overlay" onClick={() => setHistoryOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[280px] bg-surface p-4 shadow-xl">
            <History activeId={chat.conversationId} onOpen={openConv} onNew={() => openConv(null)} onClose={() => setHistoryOpen(false)} />
          </div>
        </div>
      )}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-rule pb-3">
          <button type="button" onClick={() => setHistoryOpen(true)} aria-label="Show conversation history" className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper lg:hidden"><PanelLeft className="size-4" /></button>
          <h1 className="flex-1 truncate text-lg font-semibold text-ink">AI Assistant</h1>
          {chat.messages.length > 0 && <Button variant="secondary" size="sm" onClick={() => openConv(null)}><MessageSquarePlus /> New</Button>}
        </header>
        <ChatThread chat={chat} />
      </section>
    </div>
  )
}
