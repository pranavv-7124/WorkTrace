import { Badge } from '@/components/ui/badge'
import type { MeetingStatus, ProjectStatus } from '@/features/workspace/api'

const project: Record<ProjectStatus, { label: string; tone: 'ok' | 'warn' | 'neutral' | 'signal' }> = {
  ACTIVE: { label: 'Active', tone: 'ok' }, ON_HOLD: { label: 'On hold', tone: 'warn' }, COMPLETED: { label: 'Completed', tone: 'signal' }, ARCHIVED: { label: 'Archived', tone: 'neutral' },
}
const meeting: Record<MeetingStatus, { label: string; tone: 'ok' | 'warn' | 'neutral' | 'signal' | 'danger' }> = {
  DRAFT: { label: 'No transcript yet', tone: 'neutral' }, UPLOADED: { label: 'Ready to process', tone: 'signal' },
  PROCESSING: { label: 'Processing', tone: 'warn' }, PROCESSED: { label: 'Processed', tone: 'ok' }, PROCESSING_FAILED: { label: 'Processing failed', tone: 'danger' },
}
export const ProjectStatusBadge = ({ status }: { status: ProjectStatus }) => <Badge tone={project[status].tone}>{project[status].label}</Badge>
export const MeetingStatusBadge = ({ status }: { status: MeetingStatus }) => <Badge tone={meeting[status].tone}>{meeting[status].label}</Badge>
