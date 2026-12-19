import { useEffect, useState } from 'react'
import { Dialog } from '@/components/ui/dialog'
import { Alert, Field, Select, Textarea } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { api, ApiError } from '@/lib/api'
import { useWorkspaceMutation } from '@/features/workspace/api'

export function AddDependencyDialog({ open, onOpenChange, options, defaultFrom, defaultTo, defaultNote }: {
  open: boolean; onOpenChange: (o: boolean) => void; options: { id: string; title: string }[]; defaultFrom?: string; defaultTo?: string; defaultNote?: string
}) {
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [type, setType] = useState('DEPENDS_ON'); const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useWorkspaceMutation<object>((base, v) => api(`${base}/dependencies`, { method: 'POST', json: v }), ['graph', 'links', 'risks'])
  useEffect(() => { if (open) { setFrom(defaultFrom ?? ''); setTo(defaultTo ?? ''); setType('DEPENDS_ON'); setNote(defaultNote ?? ''); setError(null) } }, [open, defaultFrom, defaultTo, defaultNote])
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a dependency" description="Say which commitment has to wait for another. Loops are refused."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button disabled={!from || !to || from === to || save.isPending} onClick={async () => {
          setError(null)
          try { await save.mutateAsync({ fromCommitmentId: from, toCommitmentId: to, type, note: note || undefined }); onOpenChange(false) }
          catch (e) { setError(e instanceof ApiError ? e.message : 'Could not add the dependency.') }
        }}>Add dependency</Button></>}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="This commitment">{(id) => <Select id={id} value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</Select>}</Field>
        <Field label="Relationship">{(id) => <Select id={id} value={type} onChange={(e) => setType(e.target.value)}><option value="DEPENDS_ON">waits for (can't finish before)</option><option value="RELATED_TO">is related to (no ordering)</option></Select>}</Field>
        <Field label="That commitment">{(id) => <Select id={id} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{options.filter((o) => o.id !== from).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</Select>}</Field>
        <Field label="Note" hint="Optional. Why does it depend on it?">{(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>
    </Dialog>
  )
}
