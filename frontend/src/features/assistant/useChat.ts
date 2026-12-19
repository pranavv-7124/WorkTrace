import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useOrgBase } from '@/features/workspace/api'
import { api, ApiError } from '@/lib/api'
import { askStream, type ChatMessage, type ProposedAction } from './api'

let seq = 0
const localId = () => `local-${Date.now()}-${seq++}`

/** One conversation's state: messages, the streaming answer, and send / retry / open / start over. */
export function useChat(initialId: string | null = null) {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const [conversationId, setConversationId] = useState<string | null>(initialId)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [stage, setStage] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const convRef = useRef(conversationId)
  convRef.current = conversationId

  const open = useCallback(async (id: string | null) => {
    abort.current?.abort()
    setConversationId(id); convRef.current = id; setMessages([]); setStage(null); setSending(false); setLoadError(null)
    if (!id || !base) return
    setLoading(true)
    try {
      const c = await api<{ messages: ChatMessage[] }>(`${base}/assistant/conversations/${id}`)
      if (convRef.current === id) setMessages(c.messages)
    } catch {
      if (convRef.current === id) { setLoadError('This conversation could not be opened. It may have been deleted.'); setConversationId(null) }
    } finally { setLoading(false) }
  }, [base])

  useEffect(() => { if (initialId) void open(initialId) }, [initialId, open])
  useEffect(() => () => abort.current?.abort(), [])

  const send = useCallback(async (text: string, replaceFailedId?: string) => {
    const message = text.trim()
    if (!message || sending || !base) return
    const ctrl = new AbortController(); abort.current = ctrl
    const userMsg: ChatMessage = { id: localId(), role: 'user', content: message, references: [], composer: null, createdAt: new Date().toISOString() }
    const botId = localId()
    const bot: ChatMessage = { id: botId, role: 'assistant', content: '', references: [], composer: null, createdAt: new Date().toISOString(), pending: true }
    setMessages((m) => [...(replaceFailedId ? m.filter((x) => x.id !== replaceFailedId) : m), ...(replaceFailedId ? [] : [userMsg]), bot])
    setSending(true); setStage('Reading your question')
    const patch = (fn: (b: ChatMessage) => ChatMessage) => setMessages((m) => m.map((x) => (x.id === botId ? fn(x) : x)))
    try {
      await askStream(base, message, convRef.current, {
        onMeta: (meta) => { if (!convRef.current) { setConversationId(meta.conversationId); convRef.current = meta.conversationId } },
        onStage: (s) => setStage(s),
        onDelta: (t) => patch((b) => ({ ...b, content: b.content + t })),
        onDone: (d) => patch((b) => ({ ...b, id: d.messageId, pending: false, references: d.references, composer: d.composer, note: d.note, actions: d.proposedActions ?? [] })),
      }, ctrl.signal)
    } catch (e) {
      if (ctrl.signal.aborted) return
      patch((b) => ({ ...b, pending: false, failed: true, content: b.content || (e instanceof Error ? e.message : 'The assistant could not answer.') }))
    } finally {
      if (abort.current === ctrl) { setSending(false); setStage(null) }
      void qc.invalidateQueries({ queryKey: ['assistant', orgId, 'conversations'] })
    }
  }, [base, orgId, qc, sending])

  /** Asks the question before a failed answer again. */
  const retry = useCallback((failedId: string) => {
    const i = messages.findIndex((m) => m.id === failedId)
    const question = [...messages.slice(0, i)].reverse().find((m) => m.role === 'user')
    if (question) void send(question.content, failedId)
  }, [messages, send])

  /** Confirms or cancels a proposed change. The server checks permissions again when it runs. */
  const decide = useCallback(async (action: ProposedAction, choice: 'confirm' | 'cancel') => {
    if (!base) return
    const setAction = (next: Partial<ProposedAction>) => setMessages((ms) => ms.map((m) => (m.actions?.some((a) => a.id === action.id)
      ? { ...m, actions: m.actions.map((a) => (a.id === action.id ? { ...a, ...next } : a)) } : m)))
    try {
      const r = await api<{ action: ProposedAction; message: ChatMessage }>(`${base}/assistant/actions/${action.id}/${choice}`, { method: 'POST' })
      setAction(r.action)
      setMessages((ms) => [...ms, r.message])
      if (choice === 'confirm') void qc.invalidateQueries({ predicate: (q) => !['assistant', 'health'].includes(String(q.queryKey[0])) })
    } catch (e) {
      const code = e instanceof ApiError ? e.code : ''
      const message = e instanceof Error ? e.message : 'That could not be done.'
      setAction({ status: code === 'ACTION_EXPIRED' || code === 'STALE_ACTION' ? 'EXPIRED' : code === 'ALREADY_DECIDED' ? action.status : 'FAILED', result: message })
    }
  }, [base, qc])

  return { conversationId, messages, stage, sending, loading, loadError, send, retry, open, decide }
}
