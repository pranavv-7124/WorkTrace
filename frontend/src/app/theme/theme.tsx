import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'
export type Accent = 'blue' | 'teal' | 'violet' | 'graphite'

export const accents: { id: Accent; label: string; swatch: string }[] = [
  { id: 'blue', label: 'Signal blue', swatch: '#2f5bea' },
  { id: 'teal', label: 'Teal', swatch: '#0e7c7b' },
  { id: 'violet', label: 'Violet', swatch: '#6a46d9' },
  { id: 'graphite', label: 'Graphite', swatch: '#2f3b55' },
]

interface ThemeState {
  mode: ThemeMode
  resolved: 'light' | 'dark'
  accent: Accent
  setMode: (m: ThemeMode) => void
  setAccent: (a: Accent) => void
}

const ThemeContext = createContext<ThemeState | null>(null)

// Storage can be unavailable (private mode, blocked cookies): fall back to defaults silently.
function read<T extends string>(key: string, fallback: T): T {
  try { return (localStorage.getItem(key) as T) ?? fallback } catch { return fallback }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* not persisted */ }
}

const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => read('wt-theme', 'system'))
  const [accent, setAccentState] = useState<Accent>(() => read('wt-accent', 'blue'))
  const [systemDark, setSystemDark] = useState(() => media().matches)

  useEffect(() => {
    const mq = media()
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark')
    document.documentElement.dataset.accent = accent
  }, [resolved, accent])

  const setMode = useCallback((m: ThemeMode) => { setModeState(m); write('wt-theme', m) }, [])
  const setAccent = useCallback((a: Accent) => { setAccentState(a); write('wt-accent', a) }, [])

  const value = useMemo(() => ({ mode, resolved, accent, setMode, setAccent }), [mode, resolved, accent, setMode, setAccent])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
