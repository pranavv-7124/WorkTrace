import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ClipboardCheck, Clock, MessageSquare, OctagonPause, UserPlus, type LucideIcon } from 'lucide-react'
import { api } from '@/lib/api'
import { useOrgBase } from '@/features/workspace/api'

export type NotificationType = 'ASSIGNED' | 'DUE_SOON' | 'OVERDUE' | 'UPSTREAM_BLOCKED' | 'COMMENT' | 'REVIEW_WAITING'
export interface Notification {
  id: string; type: NotificationType; title: string; body: string
  commitmentId: string | null; meetingId: string | null; occurredAt: string; readAt: string | null
}

export const TYPE_META: Record<NotificationType, { label: string; hint: string; icon: LucideIcon; tone: string }> = {
  ASSIGNED: { label: 'Assigned to you', hint: 'Someone makes you the owner of a commitment.', icon: UserPlus, tone: 'text-signal bg-signal-wash' },
  DUE_SOON: { label: 'Due soon', hint: 'A commitment you own is due within two days.', icon: Clock, tone: 'text-warn bg-warn-wash' },
  OVERDUE: { label: 'Overdue', hint: "A commitment you own passed its deadline and isn't completed.", icon: AlertTriangle, tone: 'text-danger bg-danger-wash' },
  UPSTREAM_BLOCKED: { label: 'Blocked prerequisite', hint: 'Work your commitment waits on is marked blocked.', icon: OctagonPause, tone: 'text-danger bg-danger-wash' },
  COMMENT: { label: 'Comments', hint: 'Someone comments on a commitment you own.', icon: MessageSquare, tone: 'text-slate bg-paper' },
  REVIEW_WAITING: { label: 'Waiting for review', hint: 'A processed meeting has items to review. Team leads and above.', icon: ClipboardCheck, tone: 'text-signal bg-signal-wash' },
}
export const ALL_TYPES = Object.keys(TYPE_META) as NotificationType[]

export const linkFor = (n: Notification) => (n.commitmentId ? `/commitments/${n.commitmentId}` : n.meetingId ? `/meetings/${n.meetingId}` : '/notifications')

export function useNotifications(filter: 'all' | 'unread' = 'all') {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['notifications', orgId, filter], queryFn: () => api<Notification[]>(`${base}/notifications?filter=${filter}`), enabled: !!orgId, refetchInterval: 60_000 })
}
export function useUnreadCount() {
  const { orgId, base } = useOrgBase()
  return useQuery({ queryKey: ['notifications-unread', orgId], queryFn: () => api<{ count: number }>(`${base}/notifications/unread-count`), enabled: !!orgId, refetchInterval: 60_000 })
}
export function useNotificationActions() {
  const { base } = useOrgBase()
  const qc = useQueryClient()
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); void qc.invalidateQueries({ queryKey: ['notifications-unread'] }) }
  const read = useMutation({ mutationFn: (id: string) => api(`${base}/notifications/${id}/read`, { method: 'POST' }), onSuccess: refresh })
  const readAll = useMutation({ mutationFn: () => api(`${base}/notifications/read-all`, { method: 'POST' }), onSuccess: refresh })
  return { read, readAll }
}
export function usePreferences() {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['notification-prefs', orgId], queryFn: () => api<{ muted: NotificationType[] }>(`${base}/notifications/preferences`), enabled: !!orgId })
  const save = useMutation({
    mutationFn: (muted: NotificationType[]) => api<{ muted: NotificationType[] }>(`${base}/notifications/preferences`, { method: 'PUT', json: { muted } }),
    onSuccess: (d) => { qc.setQueryData(['notification-prefs', orgId], d); void qc.invalidateQueries({ queryKey: ['notifications'] }) },
  })
  return { q, save }
}

export type EmailMode = 'OFF' | 'INSTANT' | 'DAILY'
export interface EmailSettings { mode: EmailMode; emailConfigured: boolean; digestHour: number; timeZone: string }
export function useEmailSettings() {
  const { orgId, base } = useOrgBase()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['notification-email', orgId], queryFn: () => api<EmailSettings>(`${base}/notifications/email`), enabled: !!orgId })
  const save = useMutation({
    mutationFn: (mode: EmailMode) => api<EmailSettings>(`${base}/notifications/email`, { method: 'PUT', json: { mode } }),
    onSuccess: (d) => qc.setQueryData(['notification-email', orgId], d),
  })
  return { q, save }
}
