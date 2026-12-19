import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useOrgBase, type ExtractedItem } from './api'

export type CommitmentStatus = 'DRAFT' | 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'CANCELLED' | 'REJECTED'
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

export interface ReviewItem extends ExtractedItem {
  reviewNote: string | null; reviewedAt: string | null; mergedIntoId: string | null
  meetingId: string; meetingTitle: string; meetingDate: string; projectId: string; projectName: string; documentName: string
  commitmentId: string | null; decisionId: string | null
}
export interface ReviewItemDetail extends ReviewItem {
  context: { number: number; text: string }[]
  history: { id: string; action: string; changes: Record<string, { from: unknown; to: unknown }>; note: string | null; createdAt: string; actorName: string }[]
}
export interface Commitment {
  id: string; title: string; description: string | null; status: CommitmentStatus; priority: Priority
  deadline: string | null; deadlineExpression: string | null; deadlineChanges: number; condition: string | null
  verificationState: 'CONFIRMED_FROM_AI' | 'MANUAL'; ownerMemberId: string | null; ownerName: string | null
  projectId: string; projectName: string; meetingId: string | null; meetingTitle: string | null; sourceItemId: string | null
  confirmedAt: string | null; completedAt: string | null; lastProgressAt: string | null; version: number; createdAt: string; updatedAt: string; commentCount: number
}
export interface CommitmentDetail extends Commitment {
  allowedTransitions: CommitmentStatus[]
  history: { id: string; fromStatus: CommitmentStatus | null; toStatus: CommitmentStatus; reason: string | null; createdAt: string; actorName: string }[]
  changes: { id: string; field: string; oldValue: string | null; newValue: string | null; createdAt: string; actorName: string }[]
  comments: { id: string; body: string; createdAt: string; authorName: string; authorId: string }[]
  evidence: { id: string; kind: 'SOURCE_QUOTE' | 'LINK' | 'NOTE'; documentId: string | null; documentName: string | null; quote: string | null; lineNumber: number | null; url: string | null; note: string | null; createdAt: string; addedByName: string }[]
}
export interface Summary { mineOpen: number; mineOverdue: number; mineDueWeek: number; orgOpen: number; orgOverdue: number; orgBlocked: number; orgCompleted: number }
export interface Decision {
  id: string; title: string; description: string | null; decisionDate: string; implementationStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'IMPLEMENTED' | 'ABANDONED'
  evidenceText: string | null; lineNumber: number | null; documentId: string | null; documentName: string | null; ownerMemberId: string | null; ownerName: string | null
  projectId: string; projectName: string; meetingId: string | null; meetingTitle: string | null; createdAt: string
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString()
  return p ? `?${p}` : ''
}

export function useReviewList(f: { status?: string; type?: string; projectId?: string; meetingId?: string }, enabled = true) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['review', orgId, f], queryFn: () => api<{ items: ReviewItem[]; counts: Record<string, number> }>(`${base}/review${qs(f)}`), enabled: !!orgId && enabled, placeholderData: (p) => p })
}
export function useReviewItem(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['review-item', orgId, id], queryFn: () => api<ReviewItemDetail>(`${base}/review/${id}`), enabled: !!orgId && !!id })
}
export function usePendingCount(enabled: boolean) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['review-count', orgId], queryFn: () => api<{ pending: number }>(`${base}/review/pending-count`), enabled: !!orgId && enabled, refetchInterval: 30_000 })
}
export function useCommitments(f: { scope?: string; status?: string; due?: string; projectId?: string; ownerMemberId?: string; q?: string }) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['commitments', orgId, f], queryFn: () => api<Commitment[]>(`${base}/commitments${qs(f)}`), enabled: !!orgId, placeholderData: (p) => p })
}
export function useCommitment(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['commitment', orgId, id], queryFn: () => api<CommitmentDetail>(`${base}/commitments/${id}`), enabled: !!orgId && !!id })
}
export function useSummary() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['commitments-summary', orgId], queryFn: () => api<Summary>(`${base}/commitments/summary`), enabled: !!orgId })
}
export function useDecisions(f: { status?: string; projectId?: string; q?: string } = {}) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['decisions', orgId, f], queryFn: () => api<Decision[]>(`${base}/decisions${qs(f)}`), enabled: !!orgId, placeholderData: (p) => p })
}

export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'
export interface Indicator { code: string; level: 'HIGH' | 'MEDIUM'; label: string; reason: string; relatedIds: string[]; action: string }
export interface Risk { level: RiskLevel; indicators: Indicator[] }
export interface GraphNode { id: string; title: string; status: CommitmentStatus; deadline: string | null; priority: Priority; ownerName: string | null; projectId: string; projectName: string; layer: number; risk: Risk }
export interface GraphEdge { id: string; from: string; to: string; type: 'DEPENDS_ON' | 'RELATED_TO'; note: string | null }
export interface DepSuggestion { fromId: string; toId: string; reason: string; phrase: string; score: number; fromTitle?: string; toTitle?: string }
export interface LinkRef { id: string; title: string; status: CommitmentStatus; deadline: string | null; ownerName: string | null; risk: RiskLevel; depth?: number; edgeId?: string; via?: string[] }
export interface Links { risk: Risk; upstream: LinkRef[]; downstream: LinkRef[]; related: LinkRef[]; decisions: { id: string; title: string; implementationStatus: string; linkId: string }[]; suggestions: DepSuggestion[] }
export interface RiskRow extends Omit<GraphNode, 'layer'> { risk: Risk }

export function useGraph(projectId?: string, show: 'open' | 'all' = 'open') {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['graph', orgId, projectId, show], queryFn: () => api<{ nodes: GraphNode[]; edges: GraphEdge[]; suggestions: DepSuggestion[] }>(`${base}/graph${qs({ projectId, show })}`), enabled: !!orgId, placeholderData: (p) => p })
}
export function useLinks(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['links', orgId, id], queryFn: () => api<Links>(`${base}/commitments/${id}/links`), enabled: !!orgId && !!id })
}
export function useRisks(projectId?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['risks', orgId, projectId], queryFn: () => api<RiskRow[]>(`${base}/risks${qs({ projectId })}`), enabled: !!orgId })
}
export function useDecisionLinks(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['decision-links', orgId, id], queryFn: () => api<{ linkId: string; id: string; title: string; status: CommitmentStatus; deadline: string | null; ownerName: string | null }[]>(`${base}/decisions/${id}/commitments`), enabled: !!orgId && !!id })
}
export function useDecisionProgress() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['decisions-progress', orgId], queryFn: () => api<Record<string, { total: number; completed: number }>>(`${base}/decisions-progress`), enabled: !!orgId })
}
