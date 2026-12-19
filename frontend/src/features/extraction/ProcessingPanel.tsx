import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Loader2, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/form'
import { api, ApiError } from '@/lib/api'
import { useProcessingJob, useWorkspaceMutation } from '@/features/workspace/api'

const providerLabel: Record<string, string> = { ollama: 'local AI model (Ollama)', gemini: 'Gemini model', rules: 'rule-based extractor' }

export function ProcessingPanel({ meetingId, hasDocuments, canProcess }: { meetingId: string; hasDocuments: boolean; canProcess: boolean }) {
  const qc = useQueryClient()
  const job = useProcessingJob(meetingId)
  const [error, setError] = useState<string | null>(null)
  const start = useWorkspaceMutation<'auto' | 'rules'>((base, provider) => api(`${base}/meetings/${meetingId}/process`, { method: 'POST', json: { provider } }), ['processing', 'meeting', 'meetings'])
  const j = job.data
  const running = j && (j.status === 'QUEUED' || j.status === 'RUNNING')

  // When a run finishes, refresh the meeting and its results.
  const prev = useRef(j?.status)
  useEffect(() => {
    if (prev.current && ['QUEUED', 'RUNNING'].includes(prev.current) && j && !['QUEUED', 'RUNNING'].includes(j.status)) {
      void qc.invalidateQueries({ queryKey: ['extracted'] }); void qc.invalidateQueries({ queryKey: ['meeting'] }); void qc.invalidateQueries({ queryKey: ['meetings'] })
    }
    prev.current = j?.status
  }, [j, qc])

  const run = async (provider: 'auto' | 'rules') => {
    setError(null)
    try { await start.mutateAsync(provider) } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not start processing.') }
  }
  const pct = j && j.chunksTotal ? Math.round(((j.chunksDone + j.chunksFailed) / j.chunksTotal) * 100) : 0

  return (
    <section className="rounded-lg border border-rule bg-surface p-4">
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-signal" /> Find commitments</h2>
      {error && <div className="my-2"><Alert>{error}</Alert></div>}

      {running ? (
        <div className="space-y-2 text-[13px] text-slate" aria-live="polite">
          <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-signal" />
            {j.status === 'QUEUED' ? 'Waiting for the AI worker…' : `Reading the transcript${j.provider ? ` with the ${providerLabel[j.provider] ?? j.provider}` : ''}…`}</p>
          {j.chunksTotal > 0 && (
            <>
              <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-signal transition-[width]" style={{ width: `${pct}%` }} /></div>
              <p className="text-xs text-mist">Part {Math.min(j.chunksDone + j.chunksFailed + 1, j.chunksTotal)} of {j.chunksTotal}</p>
            </>
          )}
        </div>
      ) : j?.status === 'SUCCEEDED' ? (
        <div className="space-y-2 text-[13px]">
          <p className="text-ink">Found <span className="font-semibold">{j.itemsFound}</span> {j.itemsFound === 1 ? 'item' : 'items'} for review
            {j.provider && <span className="text-slate"> using the {providerLabel[j.provider] ?? j.provider}</span>}.</p>
          {j.itemsDropped > 0 && <p className="text-xs text-slate">{j.itemsDropped} suggestion{j.itemsDropped === 1 ? ' was' : 's were'} discarded because the quoted words weren't in the transcript.</p>}
          {j.chunksFailed > 0 && <p className="text-xs text-warn">{j.chunksFailed} part{j.chunksFailed === 1 ? '' : 's'} of the transcript couldn't be read by the model.</p>}
          {j.error && <p className="flex gap-1.5 rounded-md bg-warn-wash px-2 py-1.5 text-xs text-warn"><TriangleAlert className="mt-px size-3.5 shrink-0" />{j.error}</p>}
          <p className="text-xs text-mist">Nothing becomes a commitment until someone confirms it in the Review center.</p>
        </div>
      ) : j?.status === 'FAILED' ? (
        <div className="mb-2"><Alert>Processing failed: {j.error ?? 'unknown error'}. You can try again or use the rule-based extractor.</Alert></div>
      ) : (
        <p className="text-[13px] text-slate">{hasDocuments ? 'Read the transcript and suggest commitments, decisions, deadlines and blockers. Each suggestion keeps the sentence it came from.' : 'Add a transcript or notes first.'}</p>
      )}

      {canProcess && !running && (
        <div className="mt-3 space-y-2">
          <Button className="w-full" disabled={!hasDocuments || start.isPending} onClick={() => run('auto')}>
            {j?.status === 'SUCCEEDED' || j?.status === 'FAILED' ? <><RotateCcw /> Process again</> : <><Sparkles /> Process transcript</>}
          </Button>
          <button type="button" disabled={!hasDocuments || start.isPending} onClick={() => run('rules')}
            className="w-full text-center text-xs text-slate hover:text-signal disabled:opacity-50">Use the rule-based extractor instead (no AI)</button>
          {j?.status === 'SUCCEEDED' && <p className="text-center text-[11.5px] text-mist">Processing again replaces suggestions that haven't been reviewed.</p>}
        </div>
      )}
    </section>
  )
}
