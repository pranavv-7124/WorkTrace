import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, API_BASE, ApiError, getAccessToken, refreshSession } from '@/lib/api'
import { useOrgBase } from '@/features/workspace/api'

export interface Reference { type: 'commitment' | 'project' | 'decision' | 'meeting' | 'page'; id?: string; title: string; url: string }
export interface ProposedAction {
  id: string; type: 'complete' | 'start' | 'block' | 'deadline' | 'comment'; summary: string
  status: 'PROPOSED' | 'EXECUTED' | 'CANCELLED' | 'EXPIRED' | 'FAILED'; expiresAt: string; result: string | null
  commitment: { id: string; title: string }
}
export interface ChatMessage {
  id: string; role: 'user' | 'assistant'; content: string; references: Reference[]; composer: string | null; createdAt: string
  note?: string; pending?: boolean; failed?: boolean; actions?: ProposedAction[]
}
export interface Welcome { portal: 'admin' | 'manager' | 'employee'; welcome: string; suggestions: string[]; writer: { available: boolean; provider: string; model: string | null; detail: string | null } }
export interface ConversationSummary { id: string; title: string; updatedAt: string; messages: number }

export function useWelcome() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['assistant', orgId, 'welcome'], queryFn: () => api<Welcome>(`${base}/assistant`), enabled: !!orgId, staleTime: 60_000 })
}
export function useConversations() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['assistant', orgId, 'conversations'], queryFn: () => api<ConversationSummary[]>(`${base}/assistant/conversations`), enabled: !!orgId })
}
export function useConversation(id: string | null) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['assistant', orgId, 'conversation', id], queryFn: () => api<{ id: string; title: string; messages: ChatMessage[] }>(`${base}/assistant/conversations/${id}`), enabled: !!orgId && !!id })
}
export function useConversationActions() {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['assistant', orgId, 'conversations'] })
  return {
    remove: useMutation({ mutationFn: (id: string) => api(`${base}/assistant/conversations/${id}`, { method: 'DELETE' }), onSuccess: refresh }),
    clear: useMutation({ mutationFn: () => api(`${base}/assistant/conversations`, { method: 'DELETE' }), onSuccess: refresh }),
  }
}

export interface StreamHandlers {
  onMeta?: (m: { conversationId: string; title: string }) => void
  onStage?: (label: string) => void
  onDelta?: (text: string) => void
  onDone?: (d: { messageId: string; references: Reference[]; composer: string; note?: string; intent: string; proposedActions?: ProposedAction[] }) => void
}

/** Posts a question and reads the server-sent events as they arrive. Refreshes the session once on 401. */
export async function askStream(base: string, message: string, conversationId: string | null, h: StreamHandlers, signal?: AbortSignal, retry = true): Promise<void> {
  const res = await fetch(`${API_BASE}${base}/assistant/ask`, {
    method: 'POST', credentials: 'include', signal,
    headers: { 'Content-Type': 'application/json', ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {}) },
    body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
  })
  if (res.status === 401 && retry && (await refreshSession())) return askStream(base, message, conversationId, h, signal, false)
  if (!res.ok || !res.body) {
    const b = await res.json().catch(() => ({})) as { detail?: string; code?: string }
    throw new ApiError(res.status, b.code ?? `HTTP_${res.status}`, res.status === 429 ? "You're asking quickly. Wait a moment and try again." : b.detail ?? 'The assistant could not answer. Try again.')
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let i: number
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, i); buffer = buffer.slice(i + 2)
      const event = block.match(/^event: (.+)$/m)?.[1]
      const raw = block.match(/^data: (.+)$/m)?.[1]
      if (!event || !raw) continue
      const data = JSON.parse(raw)
      if (event === 'meta') h.onMeta?.(data)
      else if (event === 'stage') h.onStage?.(data.label)
      else if (event === 'delta') h.onDelta?.(data.text)
      else if (event === 'done') h.onDone?.(data)
      else if (event === 'error') throw new ApiError(500, 'ASSISTANT_ERROR', data.message)
    }
  }
}
