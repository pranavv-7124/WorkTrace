/**
 * Explainable risk indicators. Deterministic rules only, no model scores.
 * A risk label means "worth a look", not a prediction that someone will miss a deadline.
 */
import { reach, type Edge } from './graph.js';

export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export interface Indicator { code: string; level: Exclude<RiskLevel, 'LOW' | 'UNKNOWN'>; label: string; reason: string; relatedIds: string[]; action: string }
export interface Risk { level: RiskLevel; indicators: Indicator[] }

export interface RiskInput {
  id: string; title: string; status: string; deadline: string | null; ownerMemberId: string | null
  deadlineChanges: number; confirmedAt: Date | string | null; lastProgressAt: Date | string | null
}

const OPEN = new Set(['CONFIRMED', 'IN_PROGRESS', 'BLOCKED']);
const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function assessRisks(items: RiskInput[], edges: Edge[], now = new Date()): Map<string, Risk> {
  const today = iso(now);
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = new Map<string, Risk>();

  for (const c of items) {
    if (!OPEN.has(c.status)) { out.set(c.id, { level: 'LOW', indicators: [] }); continue; }
    const ind: Indicator[] = [];

    if (c.deadline && c.deadline < today) {
      const late = days(c.deadline, today);
      ind.push({ code: 'OVERDUE', level: 'HIGH', label: 'Past its deadline', reason: `The deadline (${c.deadline}) passed ${late} day${late === 1 ? '' : 's'} ago and it isn't completed.`, relatedIds: [], action: 'Check in with the owner and agree a new date or mark it completed.' });
    }
    if (c.status === 'BLOCKED') {
      ind.push({ code: 'BLOCKED', level: 'HIGH', label: 'Blocked', reason: 'The owner marked this as blocked.', relatedIds: [], action: 'Read the blocking reason in the activity and help remove the blocker.' });
    }
    if (!c.ownerMemberId) {
      ind.push({ code: 'NO_OWNER', level: 'MEDIUM', label: 'No owner', reason: 'Nobody is responsible for this commitment.', relatedIds: [], action: 'Assign an owner.' });
    }
    if (c.deadlineChanges >= 2) {
      ind.push({ code: 'DEADLINE_MOVED', level: 'MEDIUM', label: 'Deadline moved repeatedly', reason: `The deadline has been changed ${c.deadlineChanges} times.`, relatedIds: [], action: 'Ask whether the scope or the estimate needs revisiting.' });
    }

    // Upstream: prerequisites (direct or further up the chain) that are late or blocked.
    const upstream = reach(edges, c.id, 'up').map((r) => ({ r, u: byId.get(r.id) })).filter((x) => x.u && OPEN.has(x.u.status));
    const troubled = upstream.filter(({ u }) => u!.status === 'BLOCKED' || (u!.deadline && u!.deadline < today));
    if (troubled.length) {
      const first = troubled[0];
      const how = first.u!.status === 'BLOCKED' ? 'is blocked' : 'is past its deadline';
      ind.push({
        code: 'UPSTREAM_DELAYED', level: 'MEDIUM', label: 'Waiting on delayed work',
        reason: `“${first.u!.title}” ${how}${first.r.depth > 1 ? ` (${first.r.depth} steps upstream)` : ''}, and this depends on it.${troubled.length > 1 ? ` ${troubled.length - 1} more prerequisite${troubled.length > 2 ? 's are' : ' is'} also delayed.` : ''} This may be affected; it isn't necessarily late.`,
        relatedIds: troubled.map((t) => t.r.id), action: 'Confirm with the owner whether this deadline is still realistic.',
      });
    }
    // Direct prerequisites scheduled to finish after this one is due.
    if (c.deadline) {
      const conflicts = upstream.filter(({ r, u }) => r.depth === 1 && u!.deadline && u!.deadline > c.deadline!);
      if (conflicts.length) {
        ind.push({
          code: 'DEADLINE_CONFLICT', level: 'MEDIUM', label: 'Conflicting deadlines',
          reason: `It's due ${c.deadline}, but “${conflicts[0].u!.title}”, which it depends on, is due ${conflicts[0].u!.deadline}.`,
          relatedIds: conflicts.map((x) => x.r.id), action: 'Move one of the deadlines or remove the dependency if it is wrong.',
        });
      }
    }
    // Due soon with no sign of progress.
    if (c.deadline && c.status === 'CONFIRMED') {
      const left = days(today, c.deadline);
      const since = c.lastProgressAt ?? c.confirmedAt;
      const quietDays = since ? days(iso(new Date(since)), today) : 0;
      if (left >= 0 && left <= 3 && quietDays >= 3) {
        ind.push({ code: 'NO_PROGRESS', level: 'MEDIUM', label: 'Due soon, not started', reason: `Due in ${left} day${left === 1 ? '' : 's'} and there has been no update for ${quietDays} days.`, relatedIds: [], action: 'Ask the owner for a quick status update.' });
      }
    }

    const level: RiskLevel = ind.some((i) => i.level === 'HIGH') ? 'HIGH' : ind.length ? 'MEDIUM' : c.deadline ? 'LOW' : 'UNKNOWN';
    out.set(c.id, { level, indicators: ind });
  }
  return out;
}
