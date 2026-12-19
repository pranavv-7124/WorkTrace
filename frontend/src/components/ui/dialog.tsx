import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function Dialog({ open, onOpenChange, title, description, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=open]:animate-[wt-fade_120ms_ease-out]" />
        <D.Content
          aria-describedby={description ? undefined : undefined}
          className={cn('fixed left-1/2 top-[8vh] z-50 flex max-h-[84vh] w-[calc(100vw-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-rule bg-surface shadow-[0_24px_64px_-16px_rgb(0_0_0/0.45)] data-[state=open]:animate-[wt-pop_140ms_ease-out]', wide ? 'max-w-2xl' : 'max-w-lg')}
        >
          <div className="flex items-start justify-between gap-4 border-b border-rule px-6 py-4">
            <div>
              <D.Title className="text-base font-semibold text-ink">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[13px] text-slate">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close aria-label="Close" className="grid size-8 place-items-center rounded-md text-mist hover:bg-paper hover:text-ink"><X className="size-4" /></D.Close>
          </div>
          <div className="overflow-y-auto px-6 py-5">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-rule bg-paper/50 px-6 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
