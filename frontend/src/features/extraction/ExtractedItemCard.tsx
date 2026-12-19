import { CalendarClock, CheckCircle2, Link2, Quote, UserRound, AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { fmtDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ExtractedItem } from '@/features/workspace/api'
import { confidenceLabel, itemMeta } from './itemMeta'

/** One AI suggestion with its evidence. Everything shown here is still unconfirmed. */
export function ExtractedItemCard({ item, active, onShowInTranscript }: { item: ExtractedItem; active?: boolean; onShowInTranscript?: () => void }) {
  const meta = itemMeta[item.type]
  const Icon = meta.icon
  const ownerStated = item.signals.owner_supported
  const isWork = item.type.endsWith('COMMITMENT')
  return (
    <article className={cn('rounded-lg border bg-surface p-4 transition-colors', active ? 'border-signal ring-1 ring-signal' : 'border-rule')}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={meta.tone}><Icon className="size-3" />{meta.label}</Badge>
        <span className="text-xs text-mist" title="How sure the extractor was. A person still decides.">{confidenceLabel(item.confidence)} confidence · {Math.round(item.confidence * 100)}%</span>
        {item.reviewStatus !== 'PENDING' && <Badge>{item.reviewStatus.toLowerCase()}</Badge>}
      </div>
      <h3 className="mt-2 font-medium text-ink">{item.description}</h3>

      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {(isWork || item.type === 'DECISION' || item.ownerText) && (
          <div className="flex items-center gap-1.5">
            <UserRound className="size-3.5 text-mist" /><dt className="sr-only">Owner</dt>
            <dd className={ownerStated ? 'text-ink' : 'text-warn'}>
              {ownerStated ? (item.ownerName ?? item.ownerText) : 'No owner stated'}
              {ownerStated && (item.ownerMemberId ? <Link2 className="ml-1 inline size-3 text-signal" aria-label="linked to a member" /> : <span className="ml-1 text-xs text-mist">(not linked to a member)</span>)}
            </dd>
          </div>
        )}
        {(isWork || item.deadlineExpression) && (
          <div className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5 text-mist" /><dt className="sr-only">Deadline</dt>
            <dd className={item.deadlineExpression ? 'text-ink' : 'text-mist'}>
              {item.deadlineExpression
                ? <>“{item.deadlineExpression}”{item.deadlineResolved && <> → {fmtDate(item.deadlineResolved, { weekday: 'short', day: 'numeric', month: 'short' })}</>}
                    {item.deadlineConfidence !== null && item.deadlineConfidence < 0.7 && <span className="ml-1 text-xs text-warn">(uncertain)</span>}</>
                : 'No deadline stated'}
            </dd>
          </div>
        )}
        {item.condition && <div className="text-slate"><dt className="inline text-mist">Condition: </dt><dd className="inline">{item.condition}</dd></div>}
        {item.dependsOnText && <div className="text-slate"><dt className="inline text-mist">Waiting on: </dt><dd className="inline">{item.dependsOnText}</dd></div>}
      </dl>

      <button type="button" onClick={onShowInTranscript}
        className="group mt-3 flex w-full gap-2 rounded-md border-l-2 border-signal bg-paper/70 px-3 py-2 text-left hover:bg-signal-wash">
        <Quote className="mt-0.5 size-3.5 shrink-0 text-signal" />
        <span className="flex-1">
          <span className="font-serif text-[15px] italic leading-snug text-ink">{item.evidenceText}</span>
          <span className="mt-1 block text-xs text-mist group-hover:text-signal">{item.speaker ? `${item.speaker}, ` : ''}line {item.lineNumber} · show in transcript</span>
        </span>
      </button>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span className="flex items-center gap-1 text-ok"><CheckCircle2 className="size-3" />Quote found in transcript</span>
        {isWork && !ownerStated && <span className="flex items-center gap-1 text-warn"><AlertTriangle className="size-3" />Reviewer must assign an owner</span>}
        {item.deadlineExpression && !item.deadlineResolved && <span className="flex items-center gap-1 text-warn"><AlertTriangle className="size-3" />Date couldn't be worked out</span>}
      </div>
    </article>
  )
}
