import { useEffect } from 'react'
import { Command } from 'cmdk'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from 'react-router'
import { Monitor, Moon, PanelLeft, Sun, Palette } from 'lucide-react'
import { navFor, utilityNav } from './nav'
import { useAuth } from './auth/AuthProvider'
import { accents, useTheme } from './theme/theme'

const itemCls =
  'flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-[13.5px] text-ink data-[selected=true]:bg-signal-wash [&_svg]:size-4 [&_svg]:text-mist data-[selected=true]:[&_svg]:text-signal'
const groupCls =
  '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-mist'

export function CommandPalette({
  open, onOpenChange, onToggleSidebar,
}: { open: boolean; onOpenChange: (o: boolean) => void; onToggleSidebar: () => void }) {
  const navigate = useNavigate()
  const { setMode, setAccent } = useTheme()
  const { activeOrg } = useAuth()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); onOpenChange(!open) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  const run = (fn: () => void) => { fn(); onOpenChange(false) }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=open]:animate-[wt-fade_120ms_ease-out]" />
        <Dialog.Content
          className="fixed left-1/2 top-[14vh] z-50 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-rule bg-surface shadow-[0_24px_64px_-16px_rgb(0_0_0/0.45)] data-[state=open]:animate-[wt-pop_140ms_ease-out]"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">Command menu</Dialog.Title>
          <Command loop>
            <Command.Input
              autoFocus
              placeholder="Jump to a page or run a command"
              className="h-12 w-full border-b border-rule bg-transparent px-4 text-[15px] text-ink outline-none placeholder:text-mist"
            />
            <Command.List className="max-h-[52vh] overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-6 text-center text-slate">No matching pages or commands.</Command.Empty>
              {[...navFor(activeOrg?.role), { label: 'Account', items: utilityNav }].map((g) => (
                <Command.Group key={g.label} heading={g.label} className={groupCls}>
                  {g.items.map((i) => (
                    <Command.Item key={i.to} value={`${i.label} ${g.label}`} onSelect={() => run(() => navigate(i.to))} className={itemCls}>
                      <i.icon /> {i.label}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
              <Command.Group heading="Appearance" className={groupCls}>
                <Command.Item value="light theme" onSelect={() => run(() => setMode('light'))} className={itemCls}><Sun /> Use light theme</Command.Item>
                <Command.Item value="dark theme" onSelect={() => run(() => setMode('dark'))} className={itemCls}><Moon /> Use dark theme</Command.Item>
                <Command.Item value="system theme" onSelect={() => run(() => setMode('system'))} className={itemCls}><Monitor /> Match system theme</Command.Item>
                {accents.map((a) => (
                  <Command.Item key={a.id} value={`accent ${a.label}`} onSelect={() => run(() => setAccent(a.id))} className={itemCls}>
                    <Palette /> Accent: {a.label}
                    <span className="ml-auto size-3 rounded-full" style={{ background: a.swatch }} />
                  </Command.Item>
                ))}
                <Command.Item value="toggle sidebar collapse" onSelect={() => run(onToggleSidebar)} className={itemCls}><PanelLeft /> Collapse or expand sidebar</Command.Item>
              </Command.Group>
            </Command.List>
            <div className="flex items-center gap-3 border-t border-rule px-4 py-2 text-xs text-mist">
              <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> to move</span>
              <span><Kbd>Enter</Kbd> to open</span>
              <span><Kbd>Esc</Kbd> to close</span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-rule bg-paper px-1.5 py-px font-sans text-[11px] text-slate">{children}</kbd>
}
