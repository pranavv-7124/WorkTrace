/**
 * Suggested dependencies, computed from what was said in meetings. They are only shown,
 * with the reason; nothing is stored until a person accepts one.
 */
export interface SuggestItem { commitmentId: string; title: string; projectId: string; dependsOnText: string | null; condition: string | null; evidence: string | null }
export interface SuggestTarget { id: string; title: string; projectId: string }
export interface Suggestion { fromId: string; toId: string; reason: string; phrase: string; score: number }

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'be', 'to', 'of', 'for', 'and', 'once', 'after', 'when', 'if', 'available', 'ready', 'done', 'complete', 'completed', 'finish', 'finished', 'new', 'our', 'it', 'that', 'this', 'first', 'land', 'has', 'have', 'as', 'soon', 'in']);
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 1 && !STOP.has(w)) ?? [];

export function suggestDependencies(items: SuggestItem[], targets: SuggestTarget[], existing: Set<string>): Suggestion[] {
  const out: Suggestion[] = [];
  for (const it of items) {
    const phrase = it.dependsOnText ?? it.condition;
    if (!phrase) continue;
    const want = new Set(words(phrase));
    if (!want.size) continue;
    let best: { t: SuggestTarget; score: number } | null = null;
    for (const t of targets) {
      if (t.id === it.commitmentId || t.projectId !== it.projectId) continue;
      const have = new Set(words(t.title));
      const overlap = [...want].filter((w) => have.has(w)).length;
      const score = overlap / want.size;
      if (overlap > 0 && score >= 0.5 && (!best || score > best.score)) best = { t, score };
    }
    if (best && !existing.has(`${it.commitmentId}>${best.t.id}`)) {
      out.push({ fromId: it.commitmentId, toId: best.t.id, phrase, score: Math.round(best.score * 100) / 100,
        reason: `“${it.title}” was said to depend on “${phrase}”, which matches “${best.t.title}”.` });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
