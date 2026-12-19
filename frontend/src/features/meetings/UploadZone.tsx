import { useRef, useState, type DragEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FileUp, Loader2 } from 'lucide-react'
import { uploadFile, ApiError } from '@/lib/api'
import { fmtBytes } from '@/lib/format'
import { useOrgBase } from '@/features/workspace/api'
import { cn } from '@/lib/utils'

const ACCEPT = '.txt,.pdf,.docx,.vtt,.srt,.md'
const MAX = 10 * 1024 * 1024

interface Item { name: string; size: number; pct: number; error?: string; done?: boolean }

export function UploadZone({ meetingId }: { meetingId: string }) {
  const { base } = useOrgBase()
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [items, setItems] = useState<Item[]>([])

  const patch = (name: string, p: Partial<Item>) => setItems((list) => list.map((i) => (i.name === name ? { ...i, ...p } : i)))

  async function handle(files: FileList | null) {
    if (!files?.length) return
    const list = [...files].slice(0, 10)
    setItems((prev) => [...prev.filter((p) => !p.done && !p.error), ...list.map((f) => ({ name: f.name, size: f.size, pct: 0 }))])
    for (const f of list) {
      const ext = f.name.toLowerCase().split('.').pop() ?? ''
      if (!ACCEPT.includes(`.${ext}`)) { patch(f.name, { error: 'Upload a .txt, .pdf, .docx, .vtt or .srt file.' }); continue }
      if (f.size > MAX) { patch(f.name, { error: 'Files can be up to 10 MB.' }); continue }
      try {
        await uploadFile(`${base}/meetings/${meetingId}/documents`, f, (pct) => patch(f.name, { pct }))
        patch(f.name, { pct: 100, done: true })
        await qc.invalidateQueries({ queryKey: ['meeting'] })
        await qc.invalidateQueries({ queryKey: ['meetings'] })
      } catch (e) {
        patch(f.name, { error: e instanceof ApiError ? e.message : 'Upload failed.' })
      }
    }
  }

  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); void handle(e.dataTransfer.files) }

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}
        className={cn('flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors',
          over ? 'border-signal bg-signal-wash' : 'border-rule-strong bg-paper/40 hover:border-signal/60')}>
        <FileUp className={cn('size-6', over ? 'text-signal' : 'text-mist')} />
        <span className="font-medium text-ink">Drop a transcript here, or click to choose</span>
        <span className="text-[13px] text-mist">TXT, PDF, DOCX, or a Teams, Zoom or Meet transcript (VTT, SRT). Up to 10 MB, read as text only.</span>
      </button>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { void handle(e.target.files); e.target.value = '' }} />
      {items.length > 0 && (
        <ul className="space-y-1.5">
          {items.map((i) => (
            <li key={i.name} className="rounded-md border border-rule bg-surface px-3 py-2 text-[13px]">
              <div className="flex items-center gap-2">
                {!i.done && !i.error && <Loader2 className="size-3.5 animate-spin text-signal" />}
                <span className="flex-1 truncate text-ink">{i.name}</span>
                <span className="text-xs text-mist">{fmtBytes(i.size)}</span>
                {i.done && <span className="text-xs text-ok">Added</span>}
              </div>
              {i.error ? <p className="mt-1 text-xs text-danger">{i.error}</p> : !i.done && (
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-signal transition-[width]" style={{ width: `${i.pct}%` }} /></div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
