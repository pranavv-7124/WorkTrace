import { Badge } from '@/components/ui/badge'

/** Marks a control that is visible but not built yet, so nothing on screen pretends to work. */
export function PlannedTag({ phase }: { phase: number }) {
  return (
    <Badge tone="neutral" title={`Planned for phase ${phase}`}>
      Phase {phase}
    </Badge>
  )
}
