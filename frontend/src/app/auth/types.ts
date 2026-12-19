export type OrgRole = 'ORG_ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE' | 'VIEWER'

export type MemberPermission = 'ORG_WIDE_ACCESS' | 'INVITE_EMPLOYEES' | 'MANAGE_STRUCTURE'
export interface Membership {
  organizationId: string; name: string; slug: string; isDemo: boolean; role: OrgRole
  status: 'ACTIVE' | 'DEACTIVATED'; permissions: MemberPermission[]
  /** Set by the platform owner; the organization can't be used until restored. */
  suspended?: boolean
}
export interface Me { id: string; email: string; displayName: string; isSuperAdmin: boolean; createdAt: string; memberships: Membership[] }

export const roleLabel: Record<OrgRole, string> = {
  ORG_ADMIN: 'Admin', MANAGER: 'Manager', TEAM_LEAD: 'Team lead', EMPLOYEE: 'Employee', VIEWER: 'Viewer',
}
export const roleHelp: Record<OrgRole, string> = {
  ORG_ADMIN: 'Manages the organization, members and settings',
  MANAGER: 'Runs assigned departments and teams; reviews meetings, assigns work',
  TEAM_LEAD: 'Leads a team; reviews meetings and assigns work in it',
  EMPLOYEE: 'Works on their own commitments',
  VIEWER: 'Read-only access',
}
const rank: Record<OrgRole, number> = { ORG_ADMIN: 5, MANAGER: 4, TEAM_LEAD: 3, EMPLOYEE: 2, VIEWER: 1 }
export const atLeast = (role: OrgRole | undefined, required: OrgRole) => !!role && rank[role] >= rank[required]

export type Portal = 'admin' | 'manager' | 'employee'
export const PORTAL_ROLES: Record<Portal, OrgRole[]> = { admin: ['ORG_ADMIN'], manager: ['MANAGER', 'TEAM_LEAD'], employee: ['EMPLOYEE', 'VIEWER'] }
export const portalOf = (role: OrgRole | undefined): Portal => (role === 'ORG_ADMIN' ? 'admin' : role === 'MANAGER' || role === 'TEAM_LEAD' ? 'manager' : 'employee')
export const portalLabel: Record<Portal, string> = { admin: 'Admin', manager: 'Manager', employee: 'Employee' }

export const permissionMeta: Record<MemberPermission, { label: string; hint: string }> = {
  ORG_WIDE_ACCESS: { label: 'Company-wide access', hint: 'Sees every department, team and project, like a co-founder. People and settings stay with admins.' },
  INVITE_EMPLOYEES: { label: 'Invite employees', hint: 'Can invite employees and viewers into their own teams.' },
  MANAGE_STRUCTURE: { label: 'Manage departments and teams', hint: 'Can create, rename and remove departments and teams.' },
}

/** Admins have every permission; others only what was granted. */
export const can = (m: Pick<Membership, 'role' | 'permissions'> | null | undefined, p: MemberPermission) => !!m && (m.role === 'ORG_ADMIN' || m.permissions.includes(p))
