import { AlertTriangle, CircleCheck, CircleHelp, OctagonAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Risk, RiskLevel } from '@/features/workspace/work'

export const riskMeta: Record<RiskLevel, { label: string; tone: 'danger' | 'warn' | 'ok' | 'neutral'; icon: typeof AlertTriangle }> = {
  HIGH: { label: 'High risk', tone: 'danger', icon: OctagonAlert },
  MEDIUM: { label: 'Medium risk', tone: 'warn', icon: AlertTriangle },
  LOW: { label: 'Low risk', tone: 'ok', icon: CircleCheck },
  UNKNOWN: { label: 'Risk unknown', tone: 'neutral', icon: CircleHelp },
}

export function RiskBadge({ level }: { level: RiskLevel }) {
  const m = riskMeta[level]; const Icon = m.icon
  return <Badge tone={m.tone}><Icon className="size-3" />{m.label}</Badge>
}

/** The reasons behind a risk label, each with what to do next. */
export function RiskReasons({ risk, compact }: { risk: Risk; compact?: boolean }) {
  if (!risk.indicators.length) {
    return <p className="text-[13px] text-slate">{risk.level === 'UNKNOWN' ? 'No deadline is set, so there is nothing to measure against yet.' : 'No warning signs right now.'}</p>
  }
  return (
    <ul className="space-y-2">
      {risk.indicators.map((i) => (
        <li key={i.code} className="text-[13px]">
          <p className={i.level === 'HIGH' ? 'font-medium text-danger' : 'font-medium text-warn'}>{i.label}</p>
          <p className="text-slate">{i.reason}</p>
          {!compact && <p className="text-xs text-mist">Next step: {i.action}</p>}
        </li>
      ))}
    </ul>
  )
}
