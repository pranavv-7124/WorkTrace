import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Maximize2, MessageSquarePlus, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ChatThread } from './Chat'
import { useChat } from './useChat'

/** A floating assistant available on every page except the full assistant page. */
export function AssistantWidget() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const chat = useChat()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (pathname.startsWith('/assistant')) return null
  return (
    <>
      {open && (
        <div role="dialog" aria-label="AI Assistant" className="fixed inset-x-2 bottom-2 top-16 z-40 flex flex-col overflow-hidden rounded-xl border border-rule bg-paper shadow-[0_24px_64px_-16px_rgb(0_0_0/0.4)] sm:inset-x-auto sm:bottom-20 sm:right-5 sm:top-auto sm:h-[min(620px,calc(100dvh-7rem))] sm:w-[400px]">
          <div className="flex items-center gap-1 border-b border-rule bg-surface px-3 py-2">
            <Sparkles className="size-4 text-signal" aria-hidden />
            <p className="flex-1 text-[14px] font-semibold text-ink">AI Assistant</p>
            {chat.messages.length > 0 && <button type="button" aria-label="New conversation" title="New conversation" onClick={() => void chat.open(null)} className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper"><MessageSquarePlus className="size-4" /></button>}
            <Link to={chat.conversationId ? `/assistant?c=${chat.conversationId}` : '/assistant'} onClick={() => setOpen(false)} aria-label="Open full page" title="Open full page" className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper"><Maximize2 className="size-4" /></Link>
            <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded-md text-slate hover:bg-paper"><X className="size-4" /></button>
          </div>
          <ChatThread chat={chat} compact onNavigate={() => setOpen(false)} />
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Close AI Assistant' : 'Open AI Assistant'} aria-expanded={open}
        className={cn('fixed bottom-4 right-4 z-40 grid size-12 place-items-center rounded-full bg-signal text-white shadow-[0_8px_24px_-6px_rgb(47_91_234/0.6)] transition-colors hover:bg-signal-hover sm:bottom-5 sm:right-5', open && 'max-sm:hidden')}>
        {open ? <X className="size-5" /> : <Sparkles className="size-5" />}
      </button>
    </>
  )
}
