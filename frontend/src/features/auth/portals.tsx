import { Building2, UserRound, UsersRound, type LucideIcon } from 'lucide-react'
import type { Portal } from '@/app/auth/types'

export const PORTALS: { portal: Portal; title: string; who: string; does: string; icon: LucideIcon }[] = [
  { portal: 'admin', title: 'Admin', who: 'Founders and organization administrators', does: 'Company setup, people and invitations, organization-wide commitments and analytics.', icon: Building2 },
  { portal: 'manager', title: 'Manager', who: 'Co-founders, department managers and team leads', does: "Your teams' commitments, reviews, deadlines, blockers and dependencies.", icon: UsersRound },
  { portal: 'employee', title: 'Employee', who: 'Team members invited by their company', does: 'Your assigned commitments: update progress, report blockers, add evidence.', icon: UserRound },
]
export const portalInfo = (p: Portal) => PORTALS.find((x) => x.portal === p)!
