import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { MemberPermission, OrgRole } from '@/app/auth/types'

export interface OrgDetail { id: string; name: string; slug: string; description: string | null; industry: string | null; sizeBand: string | null; isDemo: boolean; memberCount: number; myRole: OrgRole; myPermissions: MemberPermission[]; createdAt: string }
export interface Member {
  id: string; userId: string; displayName: string; email: string | null; role: OrgRole; jobTitle: string | null; joinedAt: string
  status: 'ACTIVE' | 'DEACTIVATED'; permissions?: MemberPermission[]; lastLoginAt?: string | null
  teams: { id: string; name: string }[]; managedDepartments: { id: string; name: string }[]
}
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED'
export interface Invitation {
  id: string; email: string; displayName: string | null; role: OrgRole; jobTitle: string | null
  departmentId: string | null; teamId: string | null; departmentName: string | null; teamName: string | null; permissions: MemberPermission[]
  expiresAt: string; acceptedAt: string | null; revokedAt: string | null; emailSentAt: string | null; createdAt: string; invitedBy: string; status: InvitationStatus
}
export interface InviteInput { email: string; displayName: string; role: OrgRole; jobTitle?: string; departmentId?: string; teamId?: string; permissions?: MemberPermission[] }
export interface Delivery { id: string; emailed: boolean; inviteUrl?: string }

export const orgKeys = {
  detail: (id: string) => ['org', id] as const,
  members: (id: string) => ['org', id, 'members'] as const,
  invitations: (id: string) => ['org', id, 'invitations'] as const,
}

export const useOrgDetail = (id?: string) => useQuery({ queryKey: orgKeys.detail(id ?? ''), queryFn: () => api<OrgDetail>(`/organizations/${id}`), enabled: !!id })
export const useMembers = (id?: string) => useQuery({ queryKey: orgKeys.members(id ?? ''), queryFn: () => api<Member[]>(`/organizations/${id}/members`), enabled: !!id })
export const useInvitations = (id: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: orgKeys.invitations(id ?? ''), queryFn: () => api<Invitation[]>(`/organizations/${id}/invitations`), enabled: !!id && enabled })

export function useOrgMutations(orgId: string) {
  const qc = useQueryClient()
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['org', orgId] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }); void qc.invalidateQueries({ queryKey: ['teams'] }) }
  const base = `/organizations/${orgId}`
  return {
    updateMember: useMutation({ mutationFn: ({ memberId, ...v }: { memberId: string; role?: OrgRole; jobTitle?: string; permissions?: MemberPermission[] }) => api(`${base}/members/${memberId}`, { method: 'PATCH', json: v }), onSuccess: refresh }),
    setStatus: useMutation({ mutationFn: ({ memberId, active }: { memberId: string; active: boolean }) => api(`${base}/members/${memberId}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST' }), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (memberId: string) => api(`${base}/members/${memberId}`, { method: 'DELETE' }), onSuccess: refresh }),
    invite: useMutation({ mutationFn: (v: InviteInput) => api<Delivery>(`${base}/invitations`, { method: 'POST', json: v }), onSuccess: refresh }),
    resend: useMutation({ mutationFn: (id: string) => api<Delivery>(`${base}/invitations/${id}/resend`, { method: 'POST' }), onSuccess: refresh }),
    revoke: useMutation({ mutationFn: (id: string) => api(`${base}/invitations/${id}`, { method: 'DELETE' }), onSuccess: refresh }),
    update: useMutation({ mutationFn: (v: Partial<Pick<OrgDetail, 'name' | 'description' | 'industry' | 'sizeBand'>>) => api<OrgDetail>(base, { method: 'PATCH', json: v }), onSuccess: refresh }),
  }
}
