import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface Series { key: string; label: string; color: string }

/** Card with a Chart/Table switch: every chart has a table view carrying the same numbers. */
export function ChartCard({ title, subtitle, table, children, className }: { title: string; subtitle?: ReactNode; table: ReactNode; children: ReactNode; className?: string }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  return (
    <section className={cn('rounded-lg border border-rule bg-surface p-5', className)}>
      <div className="mb-4 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-slate">{subtitle}</p>}
        </div>
        <div role="tablist" aria-label={`${title} view`} className="flex shrink-0 rounded-md border border-rule p-0.5 text-xs">
          {(['chart', 'table'] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={cn('rounded px-2 py-0.5 capitalize', view === v ? 'bg-paper font-medium text-ink' : 'text-slate hover:text-ink')}>{v}</button>
          ))}
        </div>
      </div>
      {view === 'chart' ? children : <div className="overflow-x-auto">{table}</div>}
    </section>
  )
}

export function Legend({ items }: { items: { label: string; color: string; value?: number | string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.label}{i.value !== undefined && <span className="font-medium tabular-nums text-ink">{i.value}</span>}
        </li>
      ))}
    </ul>
  )
}

export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full text-[13px]">
      <thead><tr className="border-b border-rule text-left text-xs text-mist">{head.map((h, i) => <th key={h} className={cn('py-1.5 font-medium', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-rule last:border-0">{r.map((c, j) => <td key={j} className={cn('py-1.5 text-ink', j > 0 && 'text-right tabular-nums')}>{c}</td>)}</tr>)}</tbody>
    </table>
  )
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e!.contentRect.width)))
    ro.observe(el); setW(el.clientWidth || 600)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

function niceMax(v: number) {
  if (v <= 4) return 4
  const p = 10 ** Math.floor(Math.log10(v)); const n = v / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}

/** Grouped columns per category (e.g. week), one axis, hover tooltip per group. */
export function GroupedColumns({ data, series, categoryLabel, ariaLabel }: {
  data: ({ label: string; detail: string } & Record<string, number | string>)[]; series: Series[]; categoryLabel: string; ariaLabel: string
}) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const H = 220, top = 12, bottom = 26, left = 30
  const plotW = Math.max(100, width - left), plotH = H - top - bottom
  const max = niceMax(Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key])))))
  const band = plotW / Math.max(1, data.length)
  const bw = Math.min(24, (band * 0.7 - 2 * (series.length - 1)) / series.length)
  const groupW = bw * series.length + 2 * (series.length - 1)
  const y = (v: number) => top + plotH - (v / max) * plotH
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max].filter((t) => Number.isInteger(t))
  const labelEvery = Math.ceil(data.length / Math.max(1, Math.floor(plotW / 56)))
  const bar = (x: number, v: number, w: number) => {
    if (v <= 0) return ''
    const h = Math.max(2, (v / max) * plotH), r = Math.min(4, w / 2, h), yb = top + plotH
    return `M${x},${yb} V${yb - h + r} Q${x},${yb - h} ${x + r},${yb - h} H${x + w - r} Q${x + w},${yb - h} ${x + w},${yb - h + r} V${yb} Z`
  }
  return (
    <div ref={ref} className="relative">
      <svg width={width} height={H} role="img" aria-label={ariaLabel} className="block overflow-visible">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--viz-axis)' : 'var(--viz-grid)'} strokeWidth={1} />
            <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-mist text-[11px] tabular-nums">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = left + i * band + (band - groupW) / 2
          return (
            <g key={d.label}>
              {hover === i && <rect x={left + i * band} y={top} width={band} height={plotH} className="fill-paper" />}
              {series.map((s, j) => <path key={s.key} d={bar(x0 + j * (bw + 2), Number(d[s.key]), bw)} fill={s.color} />)}
              {i % labelEvery === 0 && <text x={left + i * band + band / 2} y={H - 8} textAnchor="middle" className="fill-mist text-[11px]">{d.label}</text>}
              <rect x={left + i * band} y={top} width={band} height={plotH + bottom} fill="transparent"
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
            </g>
          )
        })}
      </svg>
      {hover !== null && data[hover] && (
        <div role="tooltip" className="pointer-events-none absolute top-0 z-10 min-w-36 rounded-md border border-rule bg-surface px-3 py-2 text-xs shadow-[0_8px_24px_-12px_rgb(0_0_0/0.35)]"
          style={{ left: Math.min(width - 160, Math.max(0, left + hover * band + band / 2 - 72)) }}>
          <p className="mb-1 font-medium text-ink">{categoryLabel} {data[hover].detail}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-1.5 text-slate">
              <span className="size-2 rounded-sm" style={{ background: s.color }} />{s.label}
              <span className="ml-auto pl-3 font-medium tabular-nums text-ink">{data[hover][s.key]}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

/** One horizontal bar split into parts with 2px gaps; hover shows each part. */
export function SegmentedBar({ parts, ariaLabel }: { parts: { label: string; value: number; color: string }[]; ariaLabel: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0)
  const [hover, setHover] = useState<string | null>(null)
  const shown = parts.filter((p) => p.value > 0)
  return (
    <div>
      <div role="img" aria-label={ariaLabel} className="flex h-6 gap-[2px] overflow-hidden rounded">
        {shown.map((p) => (
          <div key={p.label} title={`${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`}
            onMouseEnter={() => setHover(p.label)} onMouseLeave={() => setHover(null)}
            className="transition-opacity" style={{ flexGrow: p.value, flexBasis: 0, background: p.color, opacity: hover && hover !== p.label ? 0.45 : 1 }} />
        ))}
      </div>
      <Legend items={parts.map((p) => ({ label: p.label, color: p.color, value: p.value }))} />
    </div>
  )
}

/** Labelled horizontal bars for a single measure; value at the tip. */
export function BarList({ rows, color = 'var(--viz-1)' }: { rows: { label: string; value: number; hint?: string }[]; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[110px_1fr] items-center gap-3 text-[13px]" title={r.hint}>
          <span className="truncate text-slate">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-3.5 rounded-r" style={{ width: `${(r.value / max) * 85}%`, minWidth: r.value ? 4 : 0, background: color }} />
            <span className="tabular-nums text-ink">{r.value}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
