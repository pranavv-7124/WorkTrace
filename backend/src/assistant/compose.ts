/**
 * Optional language-model phrasing of a verified answer.
 *
 * The model only ever sees records the caller is already allowed to see, plus the question (marked untrusted).
 * Its reply is accepted only if it adds no numbers and no links that weren't in those records; otherwise the
 * verified answer is shown as it is. When the AI service or the model is unavailable, the verified answer is used.
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import type { Portal } from './knowledge.js';

export interface Composed { text: string; composer: string; note?: string }

/** Shared secret between the API and the AI service, derived from the JWT secret so no extra setting is needed. */
export const internalToken = () => createHash('sha256').update(`worktrace-assistant:${env.JWT_SECRET}`).digest('hex');

const NUM = /\d+(?:[.,:]\d+)*/g;
const LINK = /\]\(([^)\s]+)\)/g;
const RAW_URL = /\bhttps?:\/\/\S+/gi;

/** Every number and link in the model's text must already exist in what it was given. */
export function validate(answer: string, allowedText: string): { ok: boolean; reason?: string } {
  const text = answer.trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > 4000) return { ok: false, reason: 'too long' };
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
    if (process.env.ASSISTANT_COMPOSE === 'off') return { text: input.draft, composer: 'verified', note: 'AI phrasing is turned off; showing the verified answer.' };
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
    const allowed = `${input.draft}\n${JSON.stringify(input.facts)}\n${input.question}`;
    const check = validate(out?.answer ?? '', allowed);
    if (!check.ok) {
      this.logger.warn(`Discarded model answer (${check.reason}); using the verified answer`);
      return { text: input.draft, composer: 'verified', note: 'The AI draft added details that weren\'t in your records, so I kept to the verified answer.' };
    }
    return { text: out!.answer!.trim(), composer: `${out!.provider ?? 'llm'}${out!.model ? `:${out!.model}` : ''}` };
  }
}
