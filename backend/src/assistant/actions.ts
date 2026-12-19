/**
 * Changes the assistant may propose. The parser here is deterministic: the language model never decides
 * what to change. A proposal only takes effect after the person confirms it, and it then runs through
 * the same service methods (and permission checks) as the buttons in the app.
 */

export type ActionType = 'complete' | 'start' | 'block' | 'deadline' | 'comment';

export interface ActionRequest {
  type: ActionType;
  /** Words naming the commitment ("the login page"), or null for "it" / "my task". */
  target: string | null;
  /** For a deadline move: the date as written ("Friday", "24 Dec"). */
  when: string | null;
  /** Reason for blocking, or the comment text, exactly as typed. */
  text: string | null;
}

const T = String.raw`(?:the |my |our |this |that )?(.+?)`;
const DONE = String.raw`(?:done|complete|completed|finished|closed)`;

/** Recognises a request to change a commitment. Works on the original text so comments keep their wording. */
export function parseAction(raw: string): ActionRequest | null {
  const s = raw.trim().replace(/[’`]/g, "'").replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  const lower = s.toLowerCase();
  if (/^(how|where|can i|what|why|who|when|is|are|did|does|do|has|have|which|should|will|would i)\b/.test(lower) && !/^(can|could|would) you\b/.test(lower)) return null; // questions, not requests
  const body = s.replace(/^(?:please |pls |can you |could you |would you |kindly )+/i, '').replace(/\s+please$/i, '');
  const m = (re: RegExp) => body.match(re);
  const target = (t: string | undefined) => {
    const x = (t ?? '').trim().replace(/^(?:the |my |our |this |that )/i, '').replace(/\s+(?:commitment|task|item)$/i, '').trim();
    return !x || /^(it|this|that|this one|that one|task|commitment|item|work|deadline|due date|this task|that task|my task|the task|this commitment|that commitment)$/i.test(x) ? null : x;
  };

  // Comments: "comment on X: text", "add a comment to X saying text", "add a note on X: text"
  let r = m(/^(?:add (?:a )?(?:comment|note)|comment|note) (?:on|to|for) (.+?)(?::|,? saying|,? that says?) (.+)$/i);
  if (r) return { type: 'comment', target: target(r[1]), when: null, text: r[2]!.trim() };
  r = m(/^(?:add (?:a )?(?:comment|note)|comment|note)(?::|,? saying) (.+)$/i);
  if (r) return { type: 'comment', target: null, when: null, text: r[1]!.trim() };

  // Deadlines: "move/change/push/extend/set the deadline of X to Friday", "move X to Friday", "push X back to 24 Dec"
  r = m(new RegExp(String.raw`^(?:move|change|push|extend|set|update|shift|reschedule)(?: back)? (?:the )?(?:deadline|due date)(?: (?:of|for|on))? ${T}(?: back)? (?:to|until|till|for) (.+)$`, 'i'))
    ?? m(new RegExp(String.raw`^(?:move|push|extend|shift|reschedule) ${T}(?: back)?(?:'s)?(?: deadline| due date)? (?:to|until|till) (.+)$`, 'i'));
  if (r) return { type: 'deadline', target: target(r[1]), when: r[2]!.trim(), text: null };
  r = m(/^(?:move|change|push|extend|set|update|shift)(?: back)? (?:the |my |its )?(?:deadline|due date) (?:to|until|till) (.+)$/i);
  if (r) return { type: 'deadline', target: null, when: r[1]!.trim(), text: null };

  // Blocked: "mark X as blocked because/by/: reason", "X is blocked by reason", "I'm blocked on X because reason"
  r = m(new RegExp(String.raw`^(?:mark|set|flag|move) ${T} (?:as |to )?blocked(?:\s*(?::|because|since|as|by|-|—|on)\s*(.+))?$`, 'i'))
    ?? m(new RegExp(String.raw`^${T} is (?:now )?blocked(?:\s*(?::|because|since|as|by|-|—|on)\s*(.+))?$`, 'i'));
  if (r) return { type: 'block', target: target(r[1]), when: null, text: r[2]?.trim() || null };

  // Done: "mark X as done", "I finished X", "X is done", "complete X", "close X"
  r = m(new RegExp(String.raw`^(?:mark|set|move) ${T} (?:as |to )?${DONE}$`, 'i'))
    ?? m(new RegExp(String.raw`^i(?:'ve| have)? (?:finished|completed|done|delivered|closed) ${T}$`, 'i'))
    ?? m(new RegExp(String.raw`^${T} is (?:now )?${DONE}$`, 'i'))
    ?? m(new RegExp(String.raw`^(?:complete|finish|close) ${T}$`, 'i'));
  if (r) return { type: 'complete', target: target(r[1]), when: null, text: null };

  // Started: "mark X as in progress", "start X", "I started X", "I'm working on X now"
  r = m(new RegExp(String.raw`^(?:mark|set|move) ${T} (?:as |to )?(?:in progress|started|in-progress|ongoing)$`, 'i'))
    ?? m(new RegExp(String.raw`^i(?:'ve| have)? started(?: (?:on|work on|working on))? ${T}$`, 'i'))
    ?? m(new RegExp(String.raw`^(?:start|begin)(?: (?:on|work on|working on))? ${T}$`, 'i'));
  if (r) return { type: 'start', target: target(r[1]), when: null, text: null };
  return null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/**
 * Resolves a written date against `today` (YYYY-MM-DD, in the organization's time zone).
 * Returns null when it isn't clearly a date, so the assistant asks instead of guessing.
 */
export function resolveDate(raw: string, today: string): string | null {
  const t = raw.toLowerCase().replace(/[,.]/g, ' ').replace(/\b(the|on|by|of|this coming)\b/g, ' ').replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ').trim();
  const base = new Date(`${today}T00:00:00Z`);
  if (t === 'today') return today;
  if (t === 'tomorrow') return iso(addDays(base, 1));
  if (t === 'day after tomorrow') return iso(addDays(base, 2));
  let m = t.match(/^in (\d{1,3}) (day|days|week|weeks)$/);
  if (m) return iso(addDays(base, Number(m[1]) * (m[2]!.startsWith('week') ? 7 : 1)));
  if (t === 'next week') return iso(addDays(base, 7));
  if (/^end (?:of )?(?:this )?week$/.test(t)) return iso(addDays(base, (5 - base.getUTCDay() + 7) % 7));
  m = t.match(/^(next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)$/);
  if (m) {
    const target = WEEKDAYS.findIndex((w) => w.startsWith(m![2]!.slice(0, 3)));
    // "Friday" is the coming Friday (a week away if today is Friday); "next Friday" is the one after that.
    // The exact date is shown in the confirmation, so the person can catch a different reading.
    let diff = (target - base.getUTCDay() + 7) % 7 || 7;
    if (m[1] && diff < 7) diff += 7;
    return iso(addDays(base, diff));
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  // "24 dec", "24 december 2026", "dec 24", "december 24 2026", "24/12", "24/12/2026"
  m = t.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/) ?? null;
  let day: number | undefined, month: number | undefined, year: number | undefined;
  if (m) { day = Number(m[1]); month = MONTHS.indexOf(m[2]!.slice(0, 3)) + 1; year = m[3] ? Number(m[3]) : undefined; }
  else if ((m = t.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/))) { month = MONTHS.indexOf(m[1]!.slice(0, 3)) + 1; day = Number(m[2]); year = m[3] ? Number(m[3]) : undefined; }
  else if ((m = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/))) { day = Number(m[1]); month = Number(m[2]); year = m[3] ? Number(m[3]) : undefined; }
  if (!day || !month || month < 1) return null;
  const y = year ?? base.getUTCFullYear();
  const d = valid(y, month, day);
  if (!d) return null;
  // Without a year, a date already past this year means next year.
  return !year && d < today ? valid(y + 1, month, day) : d;
}

function valid(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? iso(dt) : null;
}
