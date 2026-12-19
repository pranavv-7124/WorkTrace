import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-rule-strong bg-surface px-6 py-10 sm:px-10">
      <Icon className="size-5 text-mist" aria-hidden />
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <div className="max-w-[60ch] text-slate">{children}</div>
      {action && <div className="mt-2">{action}</div>}
    </section>
  )
}
