/**
 * Turns a question into a structured request, deterministically. The language model never decides
 * what data to fetch: this parser does, and every fetch is then limited to the caller's scope.
 */

export type Kind =
  | 'help' | 'greeting' | 'summary' | 'count' | 'list' | 'overdue' | 'due' | 'blockers' | 'attention'
  | 'project' | 'projects' | 'commitment' | 'decisions' | 'meeting' | 'departments' | 'teams' | 'team_progress'
  | 'notifications' | 'search' | 'unknown';
export type Subject = 'me' | 'team' | 'org';
export type Window = 'today' | 'tomorrow' | 'week' | 'next_week' | 'month';
export type StatusFilter = 'open' | 'not_started' | 'in_progress' | 'blocked' | 'completed';

export interface Parsed {
  kind: Kind;
  subject: Subject | null;     // null = not said; the caller picks the portal's default
  window: Window | null;
  overdue: boolean;
  status: StatusFilter | null;
  /** Free text after "project …", used to explain a miss without revealing anything. */
  projectHint: string | null;
  /** What the question is about ("blocking X", "status of X", "about X"), to notice names we can't match. */
  targetHint: string | null;
  /** For transcript searches: the words to look for ("what was said about the pricing page" → "pricing page"). */
  searchTerms: string | null;
}

const GENERIC = new Set(['team', 'teams', 'task', 'tasks', 'work', 'me', 'us', 'department', 'departments', 'company', 'organization', 'organisation', 'org',
  'project', 'projects', 'everything', 'things', 'it', 'them', 'commitment', 'commitments', 'deadline', 'deadlines', 'week', 'today', 'tomorrow', 'month', 'progress',
  'job', 'stuff', 'assignment', 'assignments', 'everyone', 'anything', 'something', 'now', 'currently', 'right', 'here', 'there', 'people', 'person', 'blockers', 'status',
  'pending', 'open', 'overdue', 'late', 'blocked', 'upcoming', 'completed', 'current', 'active', 'assigned', 'due', 'team\'s', 'teams\'', 'latest', 'recent', 'important', 'urgent']);

/** True when a target phrase names something specific (not "my team", "my task", "the company"). */
export const isSpecific = (hint: string | null) => !!hint && words(hint).some((w) => !GENERIC.has(w) && !/^\d+$/.test(w));

const has = (q: string, re: RegExp) => re.test(q);

export function windowOf(q: string): Window | null {
  if (has(q, /\btoday\b|\bby tonight\b|\bend of (the )?day\b/)) return 'today';
  if (has(q, /\btomorrow\b/)) return 'tomorrow';
  if (has(q, /\bnext week\b/)) return 'next_week';
  if (has(q, /\bthis week\b|\bnext (7|seven) days\b|\bwithin (a|one) week\b|\bthis coming week\b/)) return 'week';
  if (has(q, /\bthis month\b|\bnext (30|thirty) days\b/)) return 'month';
  return null;
}

export function subjectOf(q: string): Subject | null {
  if (has(q, /\b(my|our) teams?\b|\bteam'?s\b|\bthe team\b|\bmy (department|departments|reports|people|direct reports)\b|\bour department\b/)) return 'team';
  if (has(q, /\b(organi[sz]ation|company|company'?s|across|everyone|everybody|all teams|whole|org-wide|companywide)\b/)) return 'org';
  if (has(q, /\b(me|my|mine|myself)\b|\bi (have|need|am|should|must|own)\b|\bassigned to me\b/)) return 'me';
  return null;
}

function statusOf(q: string): StatusFilter | null {
  if (has(q, /\bnot started\b|\bhaven'?t started\b|\byet to start\b/)) return 'not_started';
  if (has(q, /\bin progress\b|\bworking on\b|\bongoing\b/)) return 'in_progress';
  if (has(q, /\bblocked\b/)) return 'blocked';
  if (has(q, /\b(completed|finished|done|closed|delivered)\b/)) return 'completed';
  if (has(q, /\b(pending|open|outstanding|remaining|unfinished|incomplete)\b/)) return 'open';
  return null;
}

const HELP = /^(how|where)\b|\bhow (do|can|should|would) (i|we|you|someone|an? \w+)\b|\bhow to\b|\bwhere (can|do|is|are) (i|we|the|my)\b|\bhow does\b|\bhow do (the|dependencies|notifications)\b|\bcan i (invite|create|upload|change|delete|assign|add)\b|\bwhat (can you do|is the review center|are risk labels|do the risk)\b|\bsteps? to\b|\bwho can\b/;

const FILLER_TAIL = /\s+(?:in|from|during|at)\s+(?:the |our |my |any |all |last |recent |previous )*(?:meetings?|transcripts?|calls?|syncs?|standups?|discussions?|notes)(?:\s+.*)?$|\s+(?:last|this)\s+(?:week|month)$|\s+(?:recently|lately|so far|yet)$/;

/** Finds a request to search what was said in meetings, and the words to search for. */
export function searchOf(q: string): string | null {
  const t = q.trim();
  const patterns = [
    /\b(?:search|look|find|check)(?: (?:in|through))?(?: the| our| my| all)? (?:meetings?|transcripts?|meeting notes|calls?)(?: for| about)? (.+)$/,
    /\b(?:find|search for|look for) (.+?) in (?:the |our |my |all )?(?:meetings?|transcripts?|meeting notes|calls?)\b/,
    /\b(?:what|anything) (?:did|was|were|has|have) (?:\w+ ){0,3}(?:say|said|mention|mentioned|discuss|discussed|talk(?:ed)? about|raise|raised|agree|agreed)(?: about| on| regarding)? (.+)$/,
    /\bwho (?:said|mentioned|raised|brought up|talked about|discussed|asked about|promised) (.+)$/,
    /\b(?:when|where|which meetings?|in which meetings?) (?:did|was|were|have) (?:we |they |\w+ )?(?:discuss|talk about|mention|bring up|raise|cover|say)(?:ed)? (.+)$/,
    /\bwhat did we decide (?:about|on|regarding|for) (.+)$/,
    /\b(?:has|have) (?:anyone|anybody|someone|we) (?:mentioned|talked about|discussed|raised|said anything about) (.+)$/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (!m?.[1]) continue;
    const terms = m[1].replace(FILLER_TAIL, '').replace(/^(?:the|a|an|about|on|regarding) /, '').trim();
    if (terms.length >= 2 && words(terms).some((w) => !GENERIC.has(w) && !/^(it|this|that|them|anything|something)$/.test(w))) return terms;
  }
  return null;
}

export function parse(raw: string): Parsed {
  const q = ` ${raw.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9'\s-]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const base: Omit<Parsed, 'kind'> = {
    subject: subjectOf(q.replace(/\b(my|our) attention\b|\b(do|should) i (look at|focus on|work on|check)\b/g, ' ')), window: windowOf(q), overdue: has(q, /\b(overdue|late|past due|missed( the)? deadline|behind deadline)\b/),
    status: statusOf(q),
    targetHint: q.match(/\b(?:what is|what's|what are|show me|show|list|how is|how's)\s+([a-z]+(?: [a-z]+)??)(?:'s)?\s+(?:working on|doing|tasks|commitments|work|assignments|deadlines|progress)\b/)?.[1]?.trim() ?? q.match(/\b(?:blocking|holding up|blockers (?:for|in|on)|status of|progress (?:of|on)|happening (?:with|in|on)|going on (?:with|in)|tell me about|about)\s+(?:the\s+)?([a-z0-9][a-z0-9' -]{1,50}?)\s*$/)?.[1]?.trim() ?? null,
    searchTerms: searchOf(q),
    projectHint: q.match(/\bproject ([a-z0-9][a-z0-9 -]{1,40}?)(?= (is|are|has|have|need|right|now|status|doing|going|blocked|stuck)\b| ?$)/)?.[1]?.trim() ?? null,
  };
  const k = (kind: Kind): Parsed => ({ kind, ...base });
  const t = q.trim();

  if (!t) return k('unknown');
  if (/^(hi|hello|hey|hiya|good (morning|afternoon|evening)|thanks|thank you|thx|ok|okay|cool|great)( there)?( assistant)?$/.test(t)) return k('greeting');
  // "Where did we discuss X?" is a search, not a question about using the app.
  if (base.searchTerms) return k('search');
  // Questions about using WorkTrace. "How many …" and "how is … doing" are data questions, not help.
  if (has(q, HELP) && !has(q, /\bhow many\b|\bhow much\b|\bhow (is|are) (my|our|the) \w+ (doing|going|progressing)\b|\bhow far\b|\bhow (is|are) (we|things) (doing|going)\b/)) return k('help');
  if (has(q, /\b(meeting|standup|stand-up|sync|call|retro|planning)\b/) && has(q, /\b(summar|recap|latest|last|recent|most recent|what happened|notes|outcome|discussed|takeaways)/)) return k('meeting');
  if (has(q, /\bdecid|\bdecision/)) return k('decisions');
  if (has(q, /\bdepartments?\b/) && has(q, /\b(most|highest|which|compare|each|per|by|pending|overdue|worst|ranking|breakdown)\b/)) return k('departments');
  if (has(q, /\bteams\b|\bwhich team\b/) && has(q, /\b(attention|struggl|behind|need|risk|worst|most|overdue|pending)/) && !has(q, /\bmy team\b/)) return k('teams');
  if (has(q, /\b(progress|workload|doing|performance|status)\b/) && has(q, /\b(my|our|the) team\b|\bteam'?s\b|\beach (person|member)\b|\bteam members?\b/)) return k('team_progress');
  if (has(q, /\battention\b|\bfocus on\b|\bprioriti[sz]e\b|\bshould i (work on|do|look at)\b|\burgent\b|\bneeds? action\b|\bwhat needs\b/)) return k('attention');
  if (has(q, /\bprojects\b/) && has(q, /\b(behind|falling|late|delayed|at risk|risk|overdue|slipping|schedule|trouble)\b/)) return k('projects');
  if (has(q, /\b(block|blocking|blocker|blockers|stuck|held up|holding up|risk|risks|risky|delayed|falling behind|behind schedule|impediment)/)) return k('blockers');
  if (has(q, /\b(summar|overview|progress|how are we doing|how is everything|how are things|where do we stand|status of (my|our|the) (work|company|organi[sz]ation|team|tasks)|current status|state of|update me|catch me up|briefing|health)\b/)) return k('summary');
  if (has(q, /\b(explain|what exactly|details? (of|on|about)|tell me (more )?about|describe|what do i (need|have) to (do|complete|deliver)|what is expected|requirements? (of|for))\b/)) return k('commitment');
  if (has(q, /\bhow many\b|\bnumber of\b|\bcount\b|\btotal\b/)) return k('count');
  if (base.overdue) return k('overdue');
  if (base.window || has(q, /\b(due|deadline|deadlines|upcoming|coming up|next up)\b/)) return k('due');
  if (has(q, /\bnotifications?\b|\balerts?\b|\bwhat'?s new\b|\bany updates\b/)) return k('notifications');
  if (has(q, /\b(tasks?|commitments?|work|assignments?|to-?dos?|assigned|owe|working on)\b/)) return k('list');
  return k('unknown');
}

/** A follow-up such as "and tomorrow?" or "what about Q1 Renewals?" keeps the previous question's kind. */
export function isFollowUp(raw: string) {
  const q = raw.toLowerCase().trim();
  return q.split(/\s+/).length <= 6 && /^(and|what about|how about|same for|also|only|just|now)\b|\?$/.test(q);
}

// ---------- Matching names against records the caller can see ----------

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'our', 'my', 'your', 'project', 'projects', 'commitment', 'task', 'what', 'which', 'who', 'is', 'are', 'about', 'this', 'that', 'its', 'new', 'all', 'show', 'tell', 'me', 'status', 'blocking', 'explain', 'of', 'to', 'a', 'an', 'in', 'on', 'by', 'do', 'does', 'did', 'has', 'have', 'need', 'needs']);
export const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));

export interface Match<T> { item: T; score: number }

/** Records whose name is mentioned: the whole name, or (for longer names) most of its distinctive words. */
export function mentioned<T>(question: string, items: T[], nameOf: (t: T) => string, minShare = 0.6): Match<T>[] {
  const qn = ` ${question.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const qw = new Set(words(question));
  const out: Match<T>[] = [];
  for (const item of items) {
    const name = nameOf(item);
    const norm = name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (norm.length >= 3 && qn.includes(` ${norm} `)) { out.push({ item, score: 10 + norm.length / 100 }); continue; }
    const w = words(name);
    if (!w.length) continue;
    const hit = w.filter((x) => qw.has(x) || qw.has(x.replace(/s$/, ''))).length;
    const share = hit / w.length;
    if ((w.length === 1 && hit === 1 && w[0]!.length >= 4) || (hit >= 2 && share >= minShare)) out.push({ item, score: share * 5 + hit });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

/** The single best match, or the tied candidates when the question is ambiguous. */
export function pick<T>(matches: Match<T>[]): { one?: T; several?: T[] } {
  if (!matches.length) return {};
  const top = matches[0]!.score;
  const tied = matches.filter((m) => Math.abs(m.score - top) < 0.01);
  return tied.length === 1 ? { one: tied[0]!.item } : { several: tied.map((m) => m.item) };
}
