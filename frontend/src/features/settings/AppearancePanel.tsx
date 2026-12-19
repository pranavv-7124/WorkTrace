import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { accents, useTheme, type ThemeMode } from '@/app/theme/theme'
import { cn } from '@/lib/utils'

const modes: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Match system', icon: Monitor },
]

function ThemePreview({ dark }: { dark: boolean }) {
  return (
    <svg viewBox="0 0 120 72" className="w-full rounded-md" aria-hidden>
      <rect width="120" height="72" fill={dark ? '#0c1222' : '#f6f7f9'} />
      <rect width="32" height="72" fill={dark ? '#131a2c' : '#ffffff'} />
      <rect x="6" y="8" width="20" height="4" rx="2" fill={dark ? '#323d58' : '#cfd4dd'} />
      <rect x="6" y="18" width="16" height="3" rx="1.5" fill="var(--color-signal)" />
      <rect x="6" y="25" width="18" height="3" rx="1.5" fill={dark ? '#323d58' : '#e3e6ec'} />
      <rect x="6" y="32" width="14" height="3" rx="1.5" fill={dark ? '#323d58' : '#e3e6ec'} />
      <rect x="40" y="10" width="44" height="5" rx="2" fill={dark ? '#e7ebf3' : '#13213f'} />
      <rect x="40" y="22" width="72" height="40" rx="4" fill={dark ? '#131a2c' : '#ffffff'} stroke={dark ? '#232c42' : '#e3e6ec'} />
      <rect x="47" y="30" width="34" height="3" rx="1.5" fill={dark ? '#a6afc3' : '#4a5670'} />
      <rect x="47" y="37" width="50" height="3" rx="1.5" fill={dark ? '#323d58' : '#e3e6ec'} />
      <rect x="47" y="48" width="20" height="7" rx="2" fill="var(--color-signal)" />
    </svg>
  )
}

export function AppearancePanel() {
  const { mode, accent, setMode, setAccent } = useTheme()
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="mb-2.5 text-[13px] font-medium text-ink">Theme</legend>
        <div className="grid max-w-xl grid-cols-3 gap-3" role="radiogroup">
          {modes.map((m) => {
            const selected = mode === m.id
            return (
              <button key={m.id} type="button" role="radio" aria-checked={selected} onClick={() => setMode(m.id)}
                className={cn('rounded-lg border p-2 text-left transition-colors', selected ? 'border-signal ring-1 ring-signal' : 'border-rule hover:border-rule-strong')}>
                <ThemePreview dark={m.id === 'dark' || (m.id === 'system' && systemDark)} />
                <span className="mt-2 flex items-center gap-1.5 px-1 text-[13px] text-ink">
                  <m.icon className="size-3.5 text-mist" /> {m.label}
                  {selected && <Check className="ml-auto size-3.5 text-signal" />}
                </span>
              </button>
            )
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2.5 text-[13px] font-medium text-ink">Accent colour</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {accents.map((a) => {
            const selected = accent === a.id
            return (
              <button key={a.id} type="button" role="radio" aria-checked={selected} onClick={() => setAccent(a.id)}
                className={cn('flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] transition-colors', selected ? 'border-signal bg-signal-wash text-ink' : 'border-rule text-slate hover:border-rule-strong')}>
                <span className="size-3.5 rounded-full" style={{ background: a.swatch }} />{a.label}
              </button>
            )
          })}
        </div>
      </fieldset>
    </div>
  )
}
