import type { CommitmentStatus } from '@/features/workspace/work'
import type { OrgRole } from '@/app/auth/types'
import type { Notification } from '@/features/notifications/api'

export interface WorkItem {
  id: string; title: string; status: CommitmentStatus; priority: string; deadline: string | null
  projectId: string; projectName: string; ownerName: string | null; ownerMemberId: string | null
  daysOverdue: number | null; blockedReason: string | null
}
export interface Totals { open: number; notStarted: number; inProgress: number; blocked: number; overdue: number; dueWeek: number; completed: number; completed30: number }
export interface Week { week: string; created: number; completed: number }

export interface AdminDashboard {
  kind: 'admin'
  people: { admins: number; managers: number; teamLeads: number; employees: number; viewers: number; deactivated: number; pendingInvitations: number }
  departments: { id: string; name: string; managers: string[]; teams: number; people: number; open: number; overdue: number }[]
  commitments: Totals
  highRisk: { id: string; title: string; ownerName: string | null; projectName: string; deadline: string | null; status: CommitmentStatus; reason: string }[]
  upcoming: WorkItem[]
  decisions: { total: number; notStarted: number; inProgress: number; implemented: number; recent: { id: string; title: string; status: string; decidedOn: string; projectName: string }[] }
  invitations: { id: string; email: string; displayName: string | null; role: OrgRole; expiresAt: string; teamName: string | null }[]
  activity: { action: string; createdAt: string; actorName: string | null; metadata: Record<string, unknown> }[]
  trend: Week[]
}

export interface ManagerDashboard {
  kind: 'manager'
  scope: { all: boolean; teams: number; departments: number | null }
  teams: { id: string; name: string; departmentName: string | null; members: number }[]
  team: { memberId: string; name: string; role: OrgRole; jobTitle: string | null; open: number; overdue: number; blocked: number; completed30: number; lastUpdateAt: string | null }[]
  commitments: Totals
  overdue: WorkItem[]; upcoming: WorkItem[]; blocked: WorkItem[]
  atRiskFromDependencies: { id: string; title: string; ownerName: string | null; deadline: string | null; level: string; reason: string }[]
  updates: { kind: 'STATUS' | 'COMMENT'; at: string; actorName: string; commitmentId: string; title: string; detail: CommitmentStatus | null; note: string | null }[]
  trend: Week[]
  pendingReview: number
}

export interface EmployeeDashboard {
  kind: 'employee'
  commitments: Totals
  inProgress: WorkItem[]; upcoming: WorkItem[]; overdue: WorkItem[]; blocked: WorkItem[]
  waiting: { id: string; title: string; deadline: string | null; reason: string }[]
  recent: Notification[]
  projects: { id: string; name: string; status: string; targetDate: string | null; myOpen: number; teamOpen: number }[]
  teams: { id: string; name: string }[]
}

export type Dashboard = AdminDashboard | ManagerDashboard | EmployeeDashboard
