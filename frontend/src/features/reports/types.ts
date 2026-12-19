export type ReportKind = 'weekly' | 'project' | 'overdue'
export interface Evidence { meetingId: string | null; meetingTitle: string | null; meetingDate: string | null; quote: string | null; speaker: string | null; line: number | null; document: string | null }
export interface RCommitment {
  type: 'commitment'; id: string; title: string; status: string; priority: string; owner: string | null; project: string
  deadline: string | null; completedAt: string | null; daysOverdue: number | null; waitingOnThis: number; blockedReason: string | null
  verification: 'CONFIRMED_FROM_AI' | 'MANUAL'; evidence: Evidence | null
}
export interface RDecision { type: 'decision'; id: string; title: string; status: string; owner: string | null; project: string; decidedOn: string | null; evidence: Evidence | null }
export interface RMeeting { type: 'meeting'; id: string; title: string; project: string; date: string; confirmed: number; pending: number }
export type RItem = RCommitment | RDecision | RMeeting
export interface Section { key: string; title: string; note?: string; empty: string; items: RItem[] }
export interface Report {
  kind: ReportKind; title: string; organization: string; generatedAt: string; total?: number
  period?: { from: string; to: string }
  project?: { name: string; description: string | null; status: string; target: string | null; owner: string | null }
  sections: Section[]
}
