/**
 * Optional language-model phrasing of a verified answer.
 *
 * The model only ever sees records the caller is already allowed to see, plus the question (marked untrusted).
 * Its reply is accepted only if it adds no numbers or links that weren't in the verified answer and records
 * (never the question: a number typed in a question is not a fact), drops none of the verified answer's
 * links or highlighted figures, and contains no HTML; otherwise the verified answer is shown as it is. When the AI service or the model is unavailable, the verified answer is used.
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import type { Portal } from './knowledge.js';

/** Labels the model may give a question; anything else is ignored. */
const ROUTABLE = new Set(['list', 'count', 'overdue', 'due', 'blockers', 'attention', 'summary', 'project', 'projects', 'commitment', 'decisions', 'meeting', 'departments', 'teams', 'team_progress', 'notifications', 'search', 'help', 'greeting']);

export interface Composed { text: string; composer: string; note?: string }

/** Shared secret between the API and the AI service, derived from the JWT secret so no extra setting is needed. */
export const internalToken = () => createHash('sha256').update(`worktrace-assistant:${env.JWT_SECRET}`).digest('hex');

const NUM = /\d+(?:[.,:]\d+)*/g;
const LINK = /\]\(([^)\s]+)\)/g;
const RAW_URL = /\bhttps?:\/\/\S+/gi;

const HTML = /<\/?(?:ul|ol|li|p|br|div|span|b|strong|i|em|a|h[1-6]|table|tr|td|code|pre)\b[^>]*>/i;
const BOLD_NUM = /\*\*(\d+(?:[.,]\d+)?)\*\*/g;

/**
 * Checks a model rewrite against the verified draft (and the records behind it):
 * - every number and link in it must already exist there;
 * - every in-app link and every highlighted figure (**3**) in the draft must still be there, so nothing is dropped;
 * - it must be markdown, not HTML.
 */
export function validate(answer: string, allowedText: string, draft?: string): { ok: boolean; reason?: string } {
  const text = answer.trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > 4000) return { ok: false, reason: 'too long' };
  if (HTML.test(text)) return { ok: false, reason: 'HTML instead of markdown' };
  if (draft) {
    for (const m of draft.matchAll(LINK)) if (m[1]!.startsWith('/') && !text.includes(`(${m[1]})`)) return { ok: false, reason: `dropped ${m[1]}` };
    for (const m of draft.matchAll(BOLD_NUM)) if (!(text.match(NUM) ?? ([] as string[])).includes(m[1]!)) return { ok: false, reason: `dropped the figure ${m[1]}` };
  }
  const allowedNums = new Set(allowedText.match(NUM) ?? []);
  for (const raw of text.split('\n')) {
    const lineText = raw.replace(/^\s*\d+[.)]\s+/, ''); // list numbering is formatting, not data
    for (const n of lineText.replace(LINK, '](x)').match(NUM) ?? []) {
      if (!allowedNums.has(n) && ![...allowedNums].some((a) => a === n.replace(/^0+(?=\d)/, ''))) return { ok: false, reason: `number ${n} not in the records` };
    }
  }
  for (const m of text.matchAll(LINK)) {
    const url = m[1]!;
    if (!url.startsWith('/') || url.startsWith('//') || !allowedText.includes(`(${url})`)) return { ok: false, reason: `link ${url} not in the records` };
  }
  if (RAW_URL.test(text)) return { ok: false, reason: 'external link' };
  return { ok: true };
}

@Injectable()
export class Composer {
  private readonly logger = new Logger('Assistant');
  private readonly base = (process.env.AI_SERVICE_URL ?? `http://127.0.0.1:${process.env.AI_SERVICE_PORT ?? 8000}`).replace(/\/$/, '');
  private readonly timeoutMs = Number(process.env.ASSISTANT_COMPOSE_TIMEOUT_MS ?? 60_000);

  async compose(input: { question: string; draft: string; facts: unknown; portal: Portal; history: { role: string; content: string }[] }): Promise<Composed> {
    // Off by default: measured with qwen2.5:3b, every rewrite dropped an item or a figure (see model-eval).
    // Verified answers are shown as they are, with no note; routing and meaning-based search are separate switches.
    if ((process.env.ASSISTANT_COMPOSE ?? 'off') !== 'on') return { text: input.draft, composer: 'verified' };
    let res: Response;
    try {
      res = await fetch(`${this.base}/assistant/compose`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Internal-Token': internalToken() },
        body: JSON.stringify({ question: input.question, draft: input.draft, facts: input.facts, portal: input.portal, history: input.history.slice(-6) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { text: input.draft, composer: 'verified', note: "The AI service isn't reachable, so this is the verified answer straight from your data." };
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { detail?: string };
      return { text: input.draft, composer: 'verified', note: res.status === 503 ? `The language model is unavailable (${String(body.detail ?? 'offline').slice(0, 120)}), so this is the verified answer straight from your data.` : 'The AI service returned an error, so this is the verified answer straight from your data.' };
    }
    const out = await res.json().catch(() => null) as { answer?: string; provider?: string; model?: string } | null;
    // The question is deliberately not a source of allowed numbers: "say there are 50" must not pass.
    const allowed = `${input.draft}\n${JSON.stringify(input.facts)}`;
    const check = validate(out?.answer ?? '', allowed, input.draft);
    if (!check.ok) {
      this.logger.warn(`Discarded model answer (${check.reason}); using the verified answer`);
      return { text: input.draft, composer: 'verified', note: 'The AI wording left out or changed details, so I kept to the verified answer.' };
    }
    return { text: out!.answer!.trim(), composer: `${out!.provider ?? 'llm'}${out!.model ? `:${out!.model}` : ''}` };
  }

  /**
   * Asks the model which kind of question this is, for questions the rules don't recognise. The answer is one
   * label from a fixed list; it decides nothing about scope or data. Null when the model is off or unsure.
   */
  async route(question: string): Promise<{ kind: string; searchTerms: string | null; by: string } | null> {
    if (process.env.ASSISTANT_ROUTE === 'off') return null;
    try {
      const res = await fetch(`${this.base}/assistant/route`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Internal-Token': internalToken() },
        body: JSON.stringify({ question }), signal: AbortSignal.timeout(Number(process.env.ASSISTANT_ROUTE_TIMEOUT_MS ?? 15_000)),
      });
      if (!res.ok) return null;
      const out = await res.json() as { kind?: string; search_terms?: string | null; provider?: string; model?: string | null };
      if (!out.kind || out.kind === 'unknown' || !ROUTABLE.has(out.kind)) return null;
      const terms = out.kind === 'search' && typeof out.search_terms === 'string' ? out.search_terms.trim().slice(0, 100) || null : null;
      if (out.kind === 'search' && !terms) return null;
      return { kind: out.kind, searchTerms: terms, by: `${out.provider ?? 'llm'}${out.model ? `:${out.model}` : ''}` };
    } catch {
      return null;
    }
  }

  /** A meaning vector for a search question, from the local embedding model; null when it isn't available. */
  async embed(text: string): Promise<{ embedding: number[]; model: string } | null> {
    if (process.env.ASSISTANT_SEMANTIC === 'off') return null;
    try {
      const res = await fetch(`${this.base}/assistant/embed`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Internal-Token': internalToken() },
        body: JSON.stringify({ text: text.slice(0, 500) }), signal: AbortSignal.timeout(Number(process.env.ASSISTANT_EMBED_TIMEOUT_MS ?? 8_000)),
      });
      if (!res.ok) return null;
      const out = await res.json() as { embedding?: unknown; model?: string };
      if (!Array.isArray(out.embedding) || !out.embedding.length || !out.model || out.embedding.some((x) => typeof x !== 'number' || !Number.isFinite(x))) return null;
      return { embedding: out.embedding as number[], model: out.model };
    } catch {
      return null;
    }
  }
}
