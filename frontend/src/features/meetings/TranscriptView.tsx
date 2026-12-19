import { useEffect, useMemo, useRef } from 'react'
import { cn } from '@/lib/utils'

const SPEAKER = /^(\s*(?:\[?\(?\d{1,2}:\d{2}(?::\d{2})?\)?\]?\s*[-–]?\s*)?)([A-Z][A-Za-z.'\- ]{0,38}[A-Za-z.])(\s*(?:\([^)]{0,30}\))?\s*:\s+)(.*)$/

/** Shows a transcript with line numbers; speaker names stand out, spoken words are set as evidence (serif). */
export function TranscriptView({ text, speakers, highlightLines = [], focusLine }: { text: string; speakers: string[]; highlightLines?: number[]; focusLine?: number | null }) {
  const known = useMemo(() => new Set(speakers), [speakers])
  const lines = useMemo(() => text.split('\n'), [text])
  const marked = useMemo(() => new Set(highlightLines), [highlightLines])
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (!focusLine || !list.current) return
    const el = list.current.querySelector<HTMLElement>(`[data-line="${focusLine}"]`)
    if (!el) return
    // One scroll moves both the page (the transcript can sit below the extracted items) and the list.
    // A short wait lets content above finish loading so the target doesn't shift away.
    const t = setTimeout(() => el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 250)
    return () => clearTimeout(t)
  }, [focusLine, lines])
  return (
    <ol ref={list} className="relative max-h-[60vh] overflow-y-auto rounded-lg border border-rule bg-surface py-2 text-[14px] leading-relaxed">
      {lines.map((line, i) => {
        const m = SPEAKER.exec(line)
        const isSpeaker = m && known.has(m[2].trim())
        return (
          <li key={i} data-line={i + 1} className={cn('grid grid-cols-[3.25rem_1fr] gap-2 border-l-2 px-2 transition-colors',
            focusLine === i + 1 ? 'border-signal bg-signal-wash' : marked.has(i + 1) ? 'border-signal/40 bg-signal-wash/40' : 'border-transparent hover:bg-paper/70')}>
            <span className="select-none pt-px text-right text-xs tabular-nums text-mist">{i + 1}</span>
            {line.trim() === '' ? <span className="h-3" /> : isSpeaker ? (
              <p className="pr-4">
                {m[1] && <span className="text-xs tabular-nums text-mist">{m[1]}</span>}
                <span className="font-semibold text-ink">{m[2]}</span><span className="text-mist">{m[3].replace(/\s+$/, '')} </span>
                <span className="font-serif text-[15px] text-ink">{m[4]}</span>
              </p>
            ) : <p className="whitespace-pre-wrap pr-4 text-slate">{line}</p>}
          </li>
        )
      })}
    </ol>
  )
}
