/**
 * Graph helpers over "depends on" edges (from → to means from waits for to).
 * Kept free of database code so the rules are easy to test.
 */
export interface Edge { from: string; to: string }

function adjacency(edges: Edge[], dir: 'up' | 'down') {
  const m = new Map<string, string[]>()
  for (const e of edges) {
    const [a, b] = dir === 'up' ? [e.from, e.to] : [e.to, e.from];
    m.set(a, [...(m.get(a) ?? []), b]);
  }
  return m;
}

/**
 * If adding from → to would close a loop, returns it as a readable chain
 * [from, to, …, from] (each item depends on the next); otherwise null.
 */
export function findCycle(edges: Edge[], from: string, to: string): string[] | null {
  if (from === to) return [from, from];
  const up = adjacency(edges, 'up');
  const prev = new Map<string, string | null>([[to, null]]);
  const queue = [to];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === from) {
      const chain: string[] = [];
      for (let p: string | null = from; p !== null; p = prev.get(p) ?? null) chain.unshift(p);
      return [from, ...chain];
    }
    for (const n of up.get(cur) ?? []) if (!prev.has(n)) { prev.set(n, cur); queue.push(n); }
  }
  return null;
}

export interface Reached { id: string; depth: number; via: string[] }

/** Everything reachable in one direction, with how far away it is and the path that leads there. */
export function reach(edges: Edge[], start: string, dir: 'up' | 'down'): Reached[] {
  const adj = adjacency(edges, dir);
  const seen = new Map<string, Reached>();
  const queue: Reached[] = [{ id: start, depth: 0, via: [start] }];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of adj.get(cur.id) ?? []) {
      if (n === start || seen.has(n)) continue;
      const r = { id: n, depth: cur.depth + 1, via: [...cur.via, n] };
      seen.set(n, r);
      queue.push(r);
    }
  }
  return [...seen.values()].sort((a, b) => a.depth - b.depth);
}

/** Left-to-right layers for drawing: prerequisites to the left of what depends on them. */
export function layers(nodes: string[], edges: Edge[]): Map<string, number> {
  const ids = new Set(nodes);
  const inner = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const level = new Map(nodes.map((n) => [n, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of inner) {
      const want = (level.get(e.to) ?? 0) + 1;
      if ((level.get(e.from) ?? 0) < want) { level.set(e.from, want); changed = true; }
    }
    if (!changed) break;
  }
  return level;
}
