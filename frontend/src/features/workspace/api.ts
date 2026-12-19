import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useAuth } from '@/app/auth/AuthProvider'

export type ProjectStatus = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED'
export type MeetingStatus = 'DRAFT' | 'UPLOADED' | 'PROCESSING' | 'PROCESSED' | 'PROCESSING_FAILED'

export interface Department { id: string; name: string; description: string | null; teamCount: number; projectCount: number; managers: { memberId: string; displayName: string }[] }
export interface Team { id: string; name: string; description: string | null; departmentId: string | null; departmentName: string | null; members: { memberId: string; displayName: string }[] }
export interface Project {
  id: string; name: string; description: string | null; status: ProjectStatus; startDate: string | null; targetDate: string | null
  departmentId: string | null; departmentName: string | null; teamId: string | null; teamName: string | null; ownerMemberId: string | null; ownerName: string | null
  meetingCount: number; lastMeetingAt: string | null; createdAt: string; updatedAt: string
}
export interface MeetingSummary { id: string; title: string; meetingDate: string; timezone: string; status: MeetingStatus; projectId: string; projectName: string; documentCount: number; participantCount: number }
export interface Participant { id?: string; memberId: string | null; displayName: string }
export interface DocumentSummary { id: string; kind: 'TRANSCRIPT_FILE' | 'TYPED_NOTES'; originalFilename: string; mimeType: string; sizeBytes: number; charCount: number; lineCount: number; speakers: string[]; sourceFormat?: SourceFormat | null; createdAt: string; uploadedBy: string }
export type SourceFormat = 'webvtt' | 'srt' | 'teams' | 'zoom' | 'meet'
export const SOURCE_LABEL: Record<SourceFormat, string> = { webvtt: 'captions', srt: 'subtitles', teams: 'Teams', zoom: 'Zoom', meet: 'Google Meet' }
export interface MeetingDetail {
  id: string; title: string; meetingDate: string; timezone: string; notes: string | null; status: MeetingStatus; projectId: string
  project: { id: string; name: string }; createdByName: string; participants: Participant[]; documents: DocumentSummary[]; suggestedParticipants: string[]
}
export interface DocumentFull extends DocumentSummary { meetingId: string; textContent: string }

/** Base path for the active organization; every workspace call is scoped by it. */
export function useOrgBase() {
  const { activeOrg } = useAuth()
  return { orgId: activeOrg?.organizationId, base: activeOrg ? `/organizations/${activeOrg.organizationId}` : '' }
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString()
  return p ? `?${p}` : ''
}

export function useDepartments() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['departments', orgId], queryFn: () => api<Department[]>(`${base}/departments`), enabled: !!orgId })
}
export function useTeams() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['teams', orgId], queryFn: () => api<Team[]>(`${base}/teams`), enabled: !!orgId })
}
export function useProjects(filters: { status?: string; departmentId?: string; q?: string } = {}) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['projects', orgId, filters], queryFn: () => api<Project[]>(`${base}/projects${qs(filters)}`), enabled: !!orgId, placeholderData: (p) => p })
}
export function useProject(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['project', orgId, id], queryFn: () => api<Project>(`${base}/projects/${id}`), enabled: !!orgId && !!id })
}
export function useMeetings(filters: { projectId?: string; q?: string } = {}) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['meetings', orgId, filters], queryFn: () => api<MeetingSummary[]>(`${base}/meetings${qs(filters)}`), enabled: !!orgId, placeholderData: (p) => p })
}
export function useMeeting(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['meeting', orgId, id], queryFn: () => api<MeetingDetail>(`${base}/meetings/${id}`), enabled: !!orgId && !!id })
}
export function useDocument(id?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['document', orgId, id], queryFn: () => api<DocumentFull>(`${base}/documents/${id}`), enabled: !!orgId && !!id })
}

/** Generic mutation that refreshes the given query families afterwards. */
export function useWorkspaceMutation<TVars, TRes = unknown>(fn: (base: string, v: TVars) => Promise<TRes>, invalidate: string[]) {
  const { base } = useOrgBase()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: TVars) => fn(base, v),
    onSuccess: () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
}

export type ItemType = 'COMMITMENT' | 'CONDITIONAL_COMMITMENT' | 'POTENTIAL_COMMITMENT' | 'DECISION' | 'BLOCKER' | 'DEPENDENCY'
export interface ProcessingJob {
  id: string; status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'; provider: string | null; model: string | null; requestedProvider: string | null
  chunksTotal: number; chunksDone: number; chunksFailed: number; itemsFound: number; itemsDropped: number; error: string | null
  createdAt: string; startedAt: string | null; finishedAt: string | null; attempts: number
}
export interface ExtractedItem {
  id: string; type: ItemType; description: string; ownerText: string | null; ownerMemberId: string | null; ownerName: string | null
  deadlineExpression: string | null; deadlineResolved: string | null; deadlineConfidence: number | null; condition: string | null; dependsOnText: string | null
  evidenceText: string; speaker: string | null; lineNumber: number | null; documentId: string; confidence: number
  signals: Record<string, boolean>; explicitFields: string[]; reviewStatus: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'AMBIGUOUS' | 'MERGED'; jobId: string
}

export function useProcessingJob(meetingId?: string) {
  const { orgId, base } = useOrgBase()
  return useQuery({
    queryKey: ['processing', orgId, meetingId],
    queryFn: () => api<ProcessingJob | null>(`${base}/meetings/${meetingId}/processing`),
    enabled: !!orgId && !!meetingId,
    refetchInterval: (q) => (q.state.data && ['QUEUED', 'RUNNING'].includes(q.state.data.status) ? 1500 : false),
  })
}
export function useExtractedItems(meetingId?: string, enabled = true) {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['extracted', orgId, meetingId], queryFn: () => api<ExtractedItem[]>(`${base}/meetings/${meetingId}/extracted-items`), enabled: !!orgId && !!meetingId && enabled })
}
