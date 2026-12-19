import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { accents, useTheme, type ThemeMode } from './theme'
import { cn } from '@/lib/utils'

const modes: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Match system', icon: Monitor },
]

export function ThemeMenu() {
  const { mode, resolved, accent, setMode, setAccent } = useTheme()
  const Current = resolved === 'dark' ? Moon : Sun
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Appearance"
        className="grid size-8 place-items-center rounded-md text-slate transition-colors hover:bg-paper hover:text-ink data-[state=open]:bg-paper"
      >
        <Current className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-56 rounded-lg border border-rule bg-surface p-1.5 text-[13px] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.35)] data-[state=open]:animate-[wt-pop_120ms_ease-out]"
        >
          <DropdownMenu.Label className="px-2 pb-1 pt-1.5 text-xs text-mist">Theme</DropdownMenu.Label>
          {modes.map((m) => (
            <DropdownMenu.Item
              key={m.id}
              onSelect={() => setMode(m.id)}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-ink outline-none data-[highlighted]:bg-paper"
            >
              <m.icon className="size-4 text-mist" />
              {m.label}
              {mode === m.id && <Check className="ml-auto size-4 text-signal" />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1.5 h-px bg-rule" />
          <DropdownMenu.Label className="px-2 pb-1.5 text-xs text-mist">Accent</DropdownMenu.Label>
          <div className="flex gap-2 px-2 pb-1.5">
            {accents.map((a) => (
              <DropdownMenu.Item
                key={a.id}
                onSelect={(e) => { e.preventDefault(); setAccent(a.id) }}
                aria-label={a.label}
                title={a.label}
                className={cn(
                  'grid size-7 cursor-default place-items-center rounded-full outline-none ring-offset-2 ring-offset-surface data-[highlighted]:ring-2 data-[highlighted]:ring-rule-strong',
                  accent === a.id && 'ring-2 ring-ink',
                )}
                style={{ background: a.swatch }}
              >
                {accent === a.id && <Check className="size-3.5 text-white" />}
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
