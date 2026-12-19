import { AlertOctagon, CircleDashed, Gavel, GitBranch, Handshake, Split, type LucideIcon } from 'lucide-react'
import type { ItemType } from '@/features/workspace/api'

export const itemMeta: Record<ItemType, { label: string; plural: string; icon: LucideIcon; tone: 'signal' | 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  COMMITMENT: { label: 'Commitment', plural: 'Commitments', icon: Handshake, tone: 'signal' },
  CONDITIONAL_COMMITMENT: { label: 'Conditional commitment', plural: 'Conditional commitments', icon: Split, tone: 'signal' },
  POTENTIAL_COMMITMENT: { label: 'Possible commitment', plural: 'Possible commitments', icon: CircleDashed, tone: 'neutral' },
  DECISION: { label: 'Decision', plural: 'Decisions', icon: Gavel, tone: 'ok' },
  BLOCKER: { label: 'Blocker', plural: 'Blockers', icon: AlertOctagon, tone: 'danger' },
  DEPENDENCY: { label: 'Dependency', plural: 'Dependencies', icon: GitBranch, tone: 'warn' },
}
export const typeOrder: ItemType[] = ['COMMITMENT', 'CONDITIONAL_COMMITMENT', 'DECISION', 'BLOCKER', 'DEPENDENCY', 'POTENTIAL_COMMITMENT']

export const confidenceLabel = (c: number) => (c >= 0.8 ? 'High' : c >= 0.6 ? 'Medium' : 'Low')
