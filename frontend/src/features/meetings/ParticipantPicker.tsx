import { useId, useState, type KeyboardEvent } from 'react'
import { Plus, X } from 'lucide-react'
import type { Member } from '@/features/settings/useOrgData'
import type { Participant } from '@/features/workspace/api'
import { cn } from '@/lib/utils'

/** Chips for participants. Pick an organization member or type a name as it appears in the transcript. */
export function ParticipantPicker({ value, onChange, members, suggestions = [] }: {
  value: Participant[]; onChange: (v: Participant[]) => void; members: Member[]; suggestions?: string[]
}) {
  const [text, setText] = useState('')
  const listId = useId()
  const has = (name: string) => value.some((p) => p.displayName.toLowerCase() === name.toLowerCase())

  const add = (raw: string) => {
    const name = raw.trim()
    if (!name || has(name)) { setText(''); return }
    const m = members.find((x) => x.displayName.toLowerCase() === name.toLowerCase() || x.displayName.split(' ')[0].toLowerCase() === name.toLowerCase())
    onChange([...value, { memberId: m?.id ?? null, displayName: m && m.displayName.toLowerCase() === name.toLowerCase() ? m.displayName : name }])
    setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text) }
    if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
  }
  const open = suggestions.filter((s) => !has(s))

  return (
    <div className="space-y-2">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-rule-strong bg-surface px-2 py-1.5 focus-within:border-signal focus-within:ring-2 focus-within:ring-signal/30">
        {value.map((p) => (
          <span key={p.displayName} className={cn('flex items-center gap-1 rounded-sm py-0.5 pl-2 pr-1 text-[13px]', p.memberId ? 'bg-signal-wash text-ink' : 'bg-paper text-slate ring-1 ring-inset ring-rule')}
            title={p.memberId ? 'Organization member' : 'Name only (not linked to a member)'}>
            {p.displayName}
            <button type="button" aria-label={`Remove ${p.displayName}`} onClick={() => onChange(value.filter((x) => x !== p))} className="grid size-4 place-items-center rounded-sm text-mist hover:text-ink"><X className="size-3" /></button>
          </span>
        ))}
        <input list={listId} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={() => text && add(text)}
          placeholder={value.length ? 'Add another' : 'Type a name or pick a member'} aria-label="Add participant"
          className="h-7 min-w-36 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-mist" />
        <datalist id={listId}>{members.filter((m) => !has(m.displayName)).map((m) => <option key={m.id} value={m.displayName} />)}</datalist>
      </div>
      {open.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
          <span className="text-mist">Found in the transcript:</span>
          {open.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="flex items-center gap-1 rounded-sm border border-dashed border-rule-strong px-1.5 py-0.5 text-slate hover:border-signal hover:text-signal">
              <Plus className="size-3" />{s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
