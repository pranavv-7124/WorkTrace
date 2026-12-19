import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { AlertCircle, Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'

const control =
  'w-full rounded-md border bg-surface px-3 text-[14px] text-ink transition-colors placeholder:text-mist focus:outline-none focus:ring-2 focus:ring-signal/30 disabled:cursor-not-allowed disabled:opacity-60'

export function Field({ label, error, hint, children, id }: { label: string; error?: string; hint?: ReactNode; children: (id: string, describedBy?: string) => ReactNode; id?: string }) {
  const auto = useId()
  const fid = id ?? auto
  const describedBy = error ? `${fid}-error` : hint ? `${fid}-hint` : undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={fid} className="block text-[13px] font-medium text-ink">{label}</label>
      {children(fid, describedBy)}
      {error ? (
        <p id={`${fid}-error`} className="flex items-center gap-1.5 text-[12.5px] text-danger"><AlertCircle className="size-3.5 shrink-0" />{error}</p>
      ) : hint ? (
        <p id={`${fid}-hint`} className="text-[12.5px] text-mist">{hint}</p>
      ) : null}
    </div>
  )
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }
export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, invalid, ...p }, ref) => (
  <input ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'h-10', invalid ? 'border-danger' : 'border-rule-strong focus:border-signal', className)} {...p} />
))

export const PasswordInput = forwardRef<HTMLInputElement, InputProps>(({ className, invalid, ...p }, ref) => {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <input ref={ref} type={show ? 'text' : 'password'} aria-invalid={invalid || undefined}
        className={cn(control, 'h-10 pr-10', invalid ? 'border-danger' : 'border-rule-strong focus:border-signal', className)} {...p} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded text-mist hover:text-ink">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  )
})

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(({ className, invalid, ...p }, ref) => (
  <select ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'h-10 pr-8', invalid ? 'border-danger' : 'border-rule-strong focus:border-signal', className)} {...p} />
))

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(({ className, invalid, ...p }, ref) => (
  <textarea ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'min-h-20 py-2', invalid ? 'border-danger' : 'border-rule-strong focus:border-signal', className)} {...p} />
))

export function Alert({ tone = 'danger', children }: { tone?: 'danger' | 'ok' | 'warn' | 'signal'; children: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-md px-3 py-2.5 text-[13px]', {
      'bg-danger-wash text-danger': tone === 'danger',
      'bg-ok-wash text-ok': tone === 'ok',
      'bg-warn-wash text-warn': tone === 'warn',
      'bg-signal-wash text-ink': tone === 'signal',
    })}>{children}</div>
  )
}
