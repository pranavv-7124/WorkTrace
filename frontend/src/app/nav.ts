import {
  BarChart3, Bell, CalendarClock, ClipboardCheck, FolderKanban, GitFork,
  FileText, Gavel, ServerCog, LayoutDashboard, ListChecks, Settings, Sparkles, UsersRound, type LucideIcon,
} from 'lucide-react'
import { portalOf, type OrgRole } from './auth/types'

export interface NavItem { to: string; label: string; icon: LucideIcon }
export interface NavGroup { label: string; items: NavItem[] }

const dashboard: NavItem = { to: '/', label: 'Dashboard', icon: LayoutDashboard }
const review: NavItem = { to: '/review', label: 'Review center', icon: ClipboardCheck }
const meetings: NavItem = { to: '/meetings', label: 'Meetings', icon: CalendarClock }
const projects: NavItem = { to: '/projects', label: 'Projects', icon: FolderKanban }
const decisions: NavItem = { to: '/decisions', label: 'Decisions', icon: Gavel }
const dependencies: NavItem = { to: '/dependencies', label: 'Dependencies', icon: GitFork }
const analytics: NavItem = { to: '/analytics', label: 'Analytics', icon: BarChart3 }
const assistant: NavItem = { to: '/assistant', label: 'AI Assistant', icon: Sparkles }
const reports: NavItem = { to: '/reports', label: 'Reports', icon: FileText }

/** Each portal has its own navigation; the server enforces the same lines. */
export function navFor(role: OrgRole | undefined): NavGroup[] {
  switch (portalOf(role)) {
    case 'admin':
      return [
        { label: 'Overview', items: [dashboard, assistant, review, meetings, { to: '/commitments', label: 'Commitments', icon: ListChecks }] },
        { label: 'Company', items: [{ to: '/people', label: 'People', icon: UsersRound }, projects, decisions, dependencies, analytics, reports] },
      ]
    case 'manager':
      return [
        { label: 'Overview', items: [dashboard, assistant, review, meetings, { to: '/commitments', label: 'Team commitments', icon: ListChecks }] },
        { label: 'Your teams', items: [{ to: '/people', label: 'My team', icon: UsersRound }, projects, decisions, dependencies, analytics, reports] },
      ]
    default:
      return [
        { label: 'Your work', items: [dashboard, assistant, { to: '/commitments', label: 'My commitments', icon: ListChecks }, projects, decisions] },
      ]
  }
}

export const utilityNav: NavItem[] = [
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Settings },
]

/** Shown only to the people who run this installation. */
export const platformNav: NavItem = { to: '/platform', label: 'Platform', icon: ServerCog }
