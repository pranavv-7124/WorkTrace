import { memo, useMemo } from 'react'
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { cn } from '@/lib/utils'
import type { GraphEdge, GraphNode } from '@/features/workspace/work'
import { statusMeta } from '@/features/commitments/meta'

type Data = GraphNode & { emphasis: 'selected' | 'impact' | 'upstream' | 'dim' | 'none' } & Record<string, unknown>

const riskBar: Record<string, string> = { HIGH: 'bg-danger', MEDIUM: 'bg-warn', LOW: 'bg-ok', UNKNOWN: 'bg-rule-strong' }

const CommitmentNode = memo(({ data }: NodeProps<Node<Data>>) => {
  const d = data
  const due = d.deadline ? new Date(d.deadline + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'No deadline'
  return (
    <div className={cn('relative w-[230px] overflow-hidden rounded-lg border bg-surface pl-3 text-left shadow-sm transition-all',
      d.emphasis === 'selected' ? 'border-signal ring-2 ring-signal' : d.emphasis === 'impact' ? 'border-warn ring-2 ring-warn/60' : d.emphasis === 'upstream' ? 'border-signal/60' : 'border-rule',
      d.emphasis === 'dim' && 'opacity-35')}>
      <span className={cn('absolute inset-y-0 left-0 w-1', riskBar[d.risk.level])} aria-hidden />
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-rule-strong" />
      <div className="py-2.5 pr-3">
        <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink">{d.title}</p>
        <p className="mt-1 truncate text-[11.5px] text-mist">{d.ownerName ?? 'No owner'} · {due}</p>
        <p className="mt-1 text-[11px] font-medium text-slate">{statusMeta[d.status].label}</p>
      </div>
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-rule-strong" />
    </div>
  )
})

const nodeTypes = { commitment: CommitmentNode }

/**
 * Prerequisites sit to the left; arrows point to the work that waits for them.
 * Selecting a commitment highlights everything downstream that could be affected.
 */
export function DependencyGraph({ nodes, edges, selected, impact, upstream, onSelect }: {
  nodes: GraphNode[]; edges: GraphEdge[]; selected: string | null; impact: Set<string>; upstream: Set<string>; onSelect: (id: string | null) => void
}) {
  const rfNodes = useMemo<Node<Data>[]>(() => {
    const byLayer = new Map<number, GraphNode[]>()
    for (const n of nodes) byLayer.set(n.layer, [...(byLayer.get(n.layer) ?? []), n])
    return nodes.map((n) => {
      const col = byLayer.get(n.layer)!
      const row = col.indexOf(n)
      const emphasis = !selected ? 'none' : n.id === selected ? 'selected' : impact.has(n.id) ? 'impact' : upstream.has(n.id) ? 'upstream' : 'dim'
      return { id: n.id, type: 'commitment', position: { x: n.layer * 290, y: row * 120 - (col.length - 1) * 60 }, data: { ...n, emphasis }, draggable: true }
    })
  }, [nodes, selected, impact, upstream])

  const rfEdges = useMemo<Edge[]>(() => edges.map((e) => {
    const hot = selected && (e.to === selected || impact.has(e.to)) && (impact.has(e.from))
    const up = selected && (e.from === selected || upstream.has(e.from)) && upstream.has(e.to)
    const related = e.type === 'RELATED_TO'
    const color = hot ? 'var(--color-warn)' : up ? 'var(--color-signal)' : 'var(--color-rule-strong)'
    return {
      id: e.id, source: e.to, target: e.from, type: 'smoothstep', animated: !!hot,
      style: { stroke: color, strokeWidth: hot || up ? 2 : 1.5, strokeDasharray: related ? '4 4' : undefined, opacity: selected && !hot && !up ? 0.35 : 1 },
      markerEnd: related ? undefined : { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
    }
  }), [edges, selected, impact, upstream])

  return (
    <div className="h-[560px] overflow-hidden rounded-lg border border-rule bg-paper/60">
      <ReactFlow key={`${nodes.length}:${edges.length}`} style={{ background: 'transparent' }} nodes={rfNodes} edges={rfEdges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
        minZoom={0.3} maxZoom={1.6} proOptions={{ hideAttribution: true }} nodesConnectable={false}
        onNodeClick={(_, n) => onSelect(n.id === selected ? null : n.id)} onPaneClick={() => onSelect(null)}>
        <Background gap={22} size={1} color="var(--color-rule)" />
        <Controls showInteractive={false} className="!rounded-md !border !border-rule !bg-surface !shadow-none [&_button]:!border-rule [&_button]:!bg-surface [&_button]:!fill-slate" />
      </ReactFlow>
    </div>
  )
}
