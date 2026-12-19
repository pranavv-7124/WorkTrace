import type { Evidence, Report, RItem } from './types'

const d = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const status = (s: string) => s.replace(/_/g, ' ').toLowerCase()

export function sourceLine(e: Evidence) {
  return [e.meetingTitle, d(e.meetingDate), e.document && e.line ? `${e.document}, line ${e.line}` : e.document].filter(Boolean).join(' · ')
}

function itemMd(i: RItem): string {
  if (i.type === 'meeting') return `- **${i.title}** (${i.project}), ${d(i.date)}: ${i.confirmed} confirmed, ${i.pending} waiting for review`
  const meta = i.type === 'commitment'
    ? [i.owner ?? 'No owner', i.project, i.status === 'COMPLETED' ? `completed ${d(i.completedAt)}` : i.deadline ? `due ${d(i.deadline)}` : 'no deadline',
       i.daysOverdue ? `${i.daysOverdue} days overdue` : '', i.waitingOnThis ? `${i.waitingOnThis} waiting on this` : '', status(i.status)]
    : [i.owner ?? 'No owner', i.project, i.decidedOn ? `decided ${d(i.decidedOn)}` : '', status(i.status)]
  let s = `- **${i.title}** (${meta.filter(Boolean).join(', ')})`
  if (i.type === 'commitment' && i.blockedReason && i.status === 'BLOCKED') s += `\n  - Blocked: ${i.blockedReason}`
  if (i.evidence?.quote) s += `\n  > "${i.evidence.quote}"${i.evidence.speaker ? ` (${i.evidence.speaker})` : ''}\n  > Source: ${sourceLine(i.evidence)}`
  else if (i.type === 'commitment' && i.verification === 'MANUAL') s += `\n  - Added by hand, not from a meeting.`
  return s
}

export function toMarkdown(r: Report) {
  const head = [`# ${r.title}`, '', `${r.organization}${r.period ? ` · ${d(r.period.from)} to ${d(r.period.to)}` : ''} · generated ${new Date(r.generatedAt).toLocaleString()}`, '']
  if (r.project) head.push(`Owner: ${r.project.owner ?? 'none'} · Status: ${status(r.project.status)}${r.project.target ? ` · Target: ${d(r.project.target)}` : ''}`, '')
  const body = r.sections.flatMap((s) => [`## ${s.title} (${s.items.length})`, '', ...(s.note ? [`_${s.note}_`, ''] : []), ...(s.items.length ? s.items.map(itemMd) : [s.empty]), ''])
  return [...head, ...body, '---', 'Every line comes from a confirmed record in WorkTrace. Quotes are the exact words the record was confirmed from.'].join('\n')
}
