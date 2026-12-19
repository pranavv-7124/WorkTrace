/**
 * Read-only, permission-checked data retrieval for the assistant.
 *
 * Every query here runs inside the caller's request context, so `scopedSql` limits it to the
 * projects (and people) the caller may see; the organization comes from the verified membership,
 * never from the question. Numbers are counted by the database. Each tool returns:
 *   - `text`: a verified markdown answer built only from the records,
 *   - `facts`: a compact copy of the same records for the language model to phrase,
 *   - `refs`: links to the pages behind the answer.
 */
import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { scopedSql, type ScopedOrg } from '../common/scope.js';
import { DependenciesService } from '../graph/dependencies.js';
import { NotificationsService } from '../notifications/notifications.js';
import type { AuthUser } from '../common/security/decorators.js';
import type { AssistantReference } from '../database/schema/index.js';
import { findHelpTopic, HELP_TOPICS, type HelpContext, type Portal } from './knowledge.js';
import { Composer } from './compose.js';
import { isSpecific, mentioned, parse, pick, words, type Parsed, type StatusFilter, type Subject, type Window } from './intents.js';

export interface ToolResult { intent: string; text: string; facts: Record<string, unknown>; refs: AssistantReference[]; records: number; clarify?: boolean }
export interface Ctx { org: ScopedOrg; user: AuthUser; portal: Portal; orgName: string; firstName: string }

interface CRow { id: string; title: string; status: string; deadline: string | null; priority: string; ownerName: string | null; ownerMemberId: string | null; projectId: string; projectName: string; blockedReason: string | null; daysOverdue: number | null }
interface Filter { owner?: string | null; projectId?: string; status?: StatusFilter | null; window?: Window | null; overdue?: boolean; upcoming?: boolean; limit?: number }

const OPEN = sql.raw(`('CONFIRMED','IN_PROGRESS','BLOCKED')`);
const STATUS_LABEL: Record<string, string> = { CONFIRMED: 'not started', IN_PROGRESS: 'in progress', BLOCKED: 'blocked', COMPLETED: 'completed', CANCELLED: 'cancelled' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WINDOW_LABEL: Record<Window, string> = { today: 'due today', tomorrow: 'due tomorrow', week: 'due in the next 7 days', next_week: 'due next week', month: 'due in the next 30 days' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Cosine similarity below which a line isn't shown as "close in meaning" (nomic-embed-text; set from the local test). */
const SIMILARITY_FLOOR = Number(process.env.ASSISTANT_SIMILARITY_FLOOR ?? 0.5);

export function fmtDay(iso: string | null): string {
  if (!iso) return 'no deadline';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const label = `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const rel = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday' : diff > 1 ? `in ${diff} days` : `${-diff} days ago`;
  return `${label} (${rel})`;
}

const link = (title: string, url: string) => `[${title.replace(/[[\]]/g, '')}](${url})`;
const cref = (c: { id: string; title: string }): AssistantReference => ({ type: 'commitment', id: c.id, title: c.title, url: `/commitments/${c.id}` });

function line(c: CRow, showOwner = true) {
  const parts = [showOwner ? c.ownerName ?? 'no owner' : null, c.projectName,
    c.deadline ? `due ${fmtDay(c.deadline)}` : 'no deadline', STATUS_LABEL[c.status] ?? c.status.toLowerCase()].filter(Boolean);
  const blocked = c.status === 'BLOCKED' && c.blockedReason ? ` (blocked: “${c.blockedReason}”)` : '';
  return `- ${link(c.title, `/commitments/${c.id}`)} · ${parts.join(' · ')}${blocked}`;
}
const factOf = (c: CRow) => ({ title: c.title, owner: c.ownerName, project: c.projectName, deadline: c.deadline, status: STATUS_LABEL[c.status], blockedReason: c.blockedReason, daysOverdue: c.daysOverdue });

@Injectable()
export class AssistantTools {
  constructor(@Inject(DB) private readonly db: Database, private readonly deps: DependenciesService, private readonly notifications: NotificationsService, private readonly composer: Composer) {}

  private async rows<T>(q: SQL) { return (await this.db.execute(q)).rows as T[]; }

  private where(ctx: Ctx, f: Filter) {
    const parts: SQL[] = [sql`c.organization_id = ${ctx.org.organizationId}`, sql`c.deleted_at is null`, sql`c.status not in ('DRAFT','REJECTED')`];
    if (f.owner) parts.push(sql`c.owner_member_id = ${f.owner}`);
    if (f.projectId) parts.push(sql`c.project_id = ${f.projectId}`);
    const st = f.status ?? (f.window || f.overdue ? 'open' : null);
    if (st === 'open') parts.push(sql`c.status in ${OPEN}`);
    else if (st === 'not_started') parts.push(sql`c.status = 'CONFIRMED'`);
    else if (st === 'in_progress') parts.push(sql`c.status = 'IN_PROGRESS'`);
    else if (st === 'blocked') parts.push(sql`c.status = 'BLOCKED'`);
    else if (st === 'completed') parts.push(sql`c.status = 'COMPLETED'`);
    if (f.overdue) parts.push(sql`c.deadline < current_date`);
    if (f.upcoming) parts.push(sql`c.deadline >= current_date`);
    if (f.window === 'today') parts.push(sql`c.deadline = current_date`);
    if (f.window === 'tomorrow') parts.push(sql`c.deadline = current_date + 1`);
    if (f.window === 'week') parts.push(sql`c.deadline between current_date and current_date + 6`);
    if (f.window === 'next_week') parts.push(sql`c.deadline between date_trunc('week', current_date)::date + 7 and date_trunc('week', current_date)::date + 13`);
    if (f.window === 'month') parts.push(sql`c.deadline between current_date and current_date + 30`);
    return sql`${sql.join(parts, sql` and `)}${scopedSql(sql`c.project_id`)}`;
  }

  async commitments(ctx: Ctx, f: Filter) {
    const w = this.where(ctx, f);
    const [{ n }] = await this.rows<{ n: number }>(sql`select count(*)::int as n from commitments c where ${w}`);
    const items = await this.rows<CRow>(sql`
      select c.id, c.title, c.status, to_char(c.deadline, 'YYYY-MM-DD') as deadline, c.priority, u.display_name as "ownerName", c.owner_member_id as "ownerMemberId",
        p.id as "projectId", p.name as "projectName",
        (select h.reason from commitment_status_history h where h.commitment_id = c.id and h.to_status = 'BLOCKED' order by h.created_at desc limit 1) as "blockedReason",
        case when c.status in ${OPEN} and c.deadline < current_date then current_date - c.deadline end as "daysOverdue"
      from commitments c join projects p on p.id = c.project_id
      left join organization_members om on om.id = c.owner_member_id left join users u on u.id = om.user_id
      where ${w}
      order by (c.status = 'COMPLETED'), c.deadline nulls last, c.title limit ${f.limit ?? 12}`);
    return { total: n, items };
  }

  // ---------- context helpers ----------

  /** Who "my"/"team"/"company" means for this portal, and how to say it. */
  resolveSubject(ctx: Ctx, s: Subject | null): { subject: Subject; owner: string | null; label: string; note?: string } {
    const restricted = !ctx.org.scope.all;
    let subject: Subject = s ?? (ctx.portal === 'employee' ? 'me' : ctx.portal === 'manager' ? 'team' : 'org');
    let note: string | undefined;
    if (subject === 'org' && ctx.portal === 'employee') { subject = 'team'; note = "I can only see your teams' projects, so this covers those."; }
    if (subject === 'org' && ctx.portal === 'manager' && restricted) { subject = 'team'; note = 'This covers the departments and teams you manage; company-wide numbers are for admins.'; }
    if (subject === 'team' && ctx.portal === 'admin') subject = 'org';
    const label = subject === 'me' ? 'assigned to you' : subject === 'org' ? `across ${ctx.orgName}` : ctx.portal === 'employee' ? "in your teams' projects" : 'in your teams';
    return { subject, owner: subject === 'me' ? ctx.org.memberId : null, label, note };
  }

  visibleProjects(ctx: Ctx) {
    return this.rows<{ id: string; name: string }>(sql`select p.id, p.name from projects p where p.organization_id = ${ctx.org.organizationId} and p.deleted_at is null${scopedSql(sql`p.id`)} order by p.name`);
  }
  visibleMembers(ctx: Ctx) {
    return this.rows<{ id: string; name: string }>(sql`select om.id, u.display_name as name from organization_members om join users u on u.id = om.user_id
      where om.organization_id = ${ctx.org.organizationId} and om.status = 'ACTIVE'${scopedSql(sql`om.id`, 'memberIds')}`);
  }
  visibleCommitments(ctx: Ctx, owner?: string | null) {
    return this.rows<{ id: string; title: string; status: string }>(sql`select c.id, c.title, c.status from commitments c where ${this.where(ctx, { owner })} order by (c.status in ${OPEN}) desc, c.updated_at desc limit 500`);
  }

  private hasLead = (ctx: Ctx) => ctx.portal !== 'employee';
  private managementOnly(what: string, ctx: Ctx): ToolResult {
    return {
      intent: 'not_permitted', records: 0, refs: [{ type: 'page', title: 'Your dashboard', url: '/' }], facts: { permitted: false, what },
      text: `${what} is a management view for team leads, managers and admins, so I can't show it in the employee portal.\n\nI can tell you about your own work instead. Try **"What is assigned to me?"** or **"What is due this week?"**.`,
    };
  }

  // ---------- tools ----------

  help(question: string, ctx: Ctx): ToolResult {
    const hc: HelpContext = { role: ctx.org.role, portal: ctx.portal, permissions: ctx.org.permissions };
    const t = findHelpTopic(question);
    if (!t) {
      const titles = HELP_TOPICS.slice(0, 8).map((x) => x.title.toLowerCase()).join(', ');
      return { intent: 'help', records: 0, refs: [], facts: { topic: null }, clarify: true, text: `I'm not sure which part of WorkTrace you mean. I can explain things like ${titles}. Which one?` };
    }
    return { intent: `help:${t.id}`, records: 0, refs: (t.links ?? []).map((l) => ({ type: 'page' as const, ...l })), facts: { topic: t.title, guide: t.answer(hc) }, text: `**${t.title}**\n\n${t.answer(hc)}` };
  }

  async list(ctx: Ctx, p: Parsed, extra: { projectId?: string; owner?: { id: string; name: string } }): Promise<ToolResult> {
    const who = this.resolveSubject(ctx, p.subject);
    const owner = extra.owner?.id ?? who.owner;
    const status = p.status ?? (p.kind === 'list' || p.kind === 'due' || p.kind === 'overdue' ? 'open' : null);
    const upcoming = p.kind === 'due' && !p.window && !p.overdue;
    const { total, items } = await this.commitments(ctx, { owner, projectId: extra.projectId, status, window: p.window, overdue: p.overdue || p.kind === 'overdue', upcoming, limit: 15 });
    const whose = extra.owner ? `owned by ${extra.owner.name}` : who.label;
    const what = [p.overdue || p.kind === 'overdue' ? 'overdue' : null, status === 'completed' ? 'completed' : status === 'blocked' ? 'blocked' : status === 'not_started' ? 'not-started' : status === 'in_progress' ? 'in-progress' : status === 'open' && !p.window && !(p.overdue || p.kind === 'overdue') ? 'open' : null].filter(Boolean).join(' ');
    const head = `${total === 0 ? 'There are no' : `There ${total === 1 ? 'is' : 'are'} **${total}**`} ${upcoming ? 'upcoming ' : what ? `${what} ` : ''}${total === 1 ? 'commitment' : 'commitments'} ${p.window ? `${WINDOW_LABEL[p.window]} ` : upcoming ? 'with a deadline from today on, ' : ''}${whose}${extra.projectId ? ` in ${items[0]?.projectName ?? 'this project'}` : ''}.`;
    const more = total > items.length ? `\n\nShowing the first ${items.length}. [See them all](/commitments${owner === ctx.org.memberId ? '' : '?scope=all'}).` : '';
    return {
      intent: p.kind, records: total, refs: items.map(cref),
      facts: { scope: whose, filter: { status, window: p.window, overdue: p.overdue }, total, shown: items.map(factOf), note: who.note },
      text: [who.note, head, items.length ? items.map((c) => line(c, owner !== ctx.org.memberId)).join('\n') + more : null].filter(Boolean).join('\n\n'),
    };
  }

  async count(ctx: Ctx, p: Parsed, extra: { projectId?: string; owner?: { id: string; name: string } }): Promise<ToolResult> {
    const r = await this.list(ctx, { ...p, kind: 'count' }, extra);
    return { ...r, intent: 'count' };
  }

  async summary(ctx: Ctx, p: Parsed): Promise<ToolResult> {
    const who = this.resolveSubject(ctx, p.subject);
    const ownerSql = who.owner ? sql` and c.owner_member_id = ${who.owner}` : sql``;
    const [t] = await this.rows<Record<string, number>>(sql`
      select count(*) filter (where c.status in ${OPEN})::int as open, count(*) filter (where c.status = 'IN_PROGRESS')::int as "inProgress",
        count(*) filter (where c.status = 'CONFIRMED')::int as "notStarted", count(*) filter (where c.status = 'BLOCKED')::int as blocked,
        count(*) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(*) filter (where c.status in ${OPEN} and c.deadline between current_date and current_date + 6)::int as "dueWeek",
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at > now() - interval '30 days')::int as "completed30"
      from commitments c where ${this.where(ctx, {})}${ownerSql}`);
    const overdue = await this.commitments(ctx, { owner: who.owner, overdue: true, limit: 5 });
    const blocked = await this.commitments(ctx, { owner: who.owner, status: 'blocked', limit: 5 });
    const soon = await this.commitments(ctx, { owner: who.owner, window: 'week', limit: 5 });
    const [dec] = await this.rows<{ n: number }>(sql`select count(*)::int as n from decisions x where x.organization_id = ${ctx.org.organizationId} and x.deleted_at is null and coalesce(x.decision_date::timestamptz, x.created_at) > now() - interval '7 days'${scopedSql(sql`x.project_id`)}`);
    const review = this.hasLead(ctx) ? (await this.rows<{ n: number }>(sql`select count(*)::int as n from extracted_items i join meetings m on m.id = i.meeting_id where i.organization_id = ${ctx.org.organizationId} and i.review_status = 'PENDING' and m.deleted_at is null${scopedSql(sql`m.project_id`)}`))[0]!.n : null;
    const lines = [
      who.note,
      `Here's where things stand ${who.label}:`,
      `- **${t!.open}** open: ${t!.inProgress} in progress, ${t!.notStarted} not started, ${t!.blocked} blocked`,
      `- **${t!.overdue}** overdue, **${t!.dueWeek}** due in the next 7 days`,
      `- **${t!.completed30}** completed in the last 30 days`,
      `- **${dec!.n}** ${dec!.n === 1 ? 'decision' : 'decisions'} recorded in the last 7 days`,
      review !== null ? `- **${review}** meeting ${review === 1 ? 'suggestion' : 'suggestions'} waiting in the [Review center](/review)` : null,
      overdue.items.length ? `\n**Overdue**\n${overdue.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      blocked.items.length ? `\n**Blocked**\n${blocked.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      soon.items.length ? `\n**Due this week**\n${soon.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      t!.open === 0 && t!.completed30 === 0 ? '\nThere are no confirmed commitments here yet. They appear once meeting suggestions are confirmed in the Review center, or added by hand.' : null,
    ].filter((x) => x !== null && x !== undefined) as string[];
    const all = [...overdue.items, ...blocked.items, ...soon.items];
    return { intent: 'summary', records: t!.open, refs: dedupe(all.map(cref)), text: lines.join('\n'),
      facts: { scope: who.label, totals: t, decisionsLast7Days: dec!.n, pendingReview: review, overdue: overdue.items.map(factOf), blocked: blocked.items.map(factOf), dueThisWeek: soon.items.map(factOf) } };
  }

  async blockers(ctx: Ctx, p: Parsed, extra: { projectId?: string; owner?: { id: string; name: string } }): Promise<ToolResult> {
    const who = this.resolveSubject(ctx, p.subject);
    const owner = extra.owner?.id ?? who.owner;
    const blocked = await this.commitments(ctx, { owner, projectId: extra.projectId, status: 'blocked', limit: 10 });
    const overdue = await this.commitments(ctx, { owner, projectId: extra.projectId, overdue: true, limit: 10 });
    // Risk is judged on the whole graph, but only the caller's visible items come back, with outside titles hidden.
    const risks = (await this.deps.risks(ctx.org.organizationId, extra.projectId ? { projectId: extra.projectId } : {}))
      .filter((r) => (!owner || r.ownerMemberId === owner) && r.risk.indicators.some((i) => i.code.startsWith('UPSTREAM') || i.code === 'DEADLINE_CONFLICT'));
    const waiting = risks.slice(0, 8).map((r) => ({ id: r.id, title: r.title, owner: r.ownerName, reason: r.risk.indicators.find((i) => i.code.startsWith('UPSTREAM') || i.code === 'DEADLINE_CONFLICT')!.reason }));
    const scope = extra.owner ? `for ${extra.owner.name}` : extra.projectId ? `in ${blocked.items[0]?.projectName ?? overdue.items[0]?.projectName ?? 'this project'}` : who.label;
    const n = blocked.total + waiting.length;
    const text = [
      who.note,
      n === 0 && overdue.total === 0 ? `Nothing is blocked or held up ${scope}.` : `Here's what is blocking or holding up work ${scope}:`,
      blocked.items.length ? `\n**Blocked by their owners (${blocked.total})**\n${blocked.items.map((c) => line(c, owner !== ctx.org.memberId)).join('\n')}` : null,
      waiting.length ? `\n**Waiting on late or blocked work (${waiting.length})**\n${waiting.map((w) => `- ${link(w.title, `/commitments/${w.id}`)} · ${w.owner ?? 'no owner'}: ${w.reason}`).join('\n')}` : null,
      overdue.items.length ? `\n**Overdue (${overdue.total})**\n${overdue.items.map((c) => line(c, owner !== ctx.org.memberId)).join('\n')}` : null,
    ].filter(Boolean).join('\n');
    return { intent: 'blockers', records: n + overdue.total, refs: dedupe([...blocked.items.map(cref), ...waiting.map(cref), ...overdue.items.map(cref)]), text,
      facts: { scope, blocked: blocked.items.map(factOf), waitingOnOtherWork: waiting, overdue: overdue.items.map(factOf) } };
  }

  async attention(ctx: Ctx, p: Parsed): Promise<ToolResult> {
    const who = this.resolveSubject(ctx, p.subject);
    const overdue = await this.commitments(ctx, { owner: who.owner, overdue: true, limit: 6 });
    const blocked = await this.commitments(ctx, { owner: who.owner, status: 'blocked', limit: 6 });
    const soon = await this.commitments(ctx, { owner: who.owner, status: 'open', window: 'tomorrow', limit: 6 });
    const today = await this.commitments(ctx, { owner: who.owner, status: 'open', window: 'today', limit: 6 });
    const review = this.hasLead(ctx) ? (await this.rows<{ n: number }>(sql`select count(*)::int as n from extracted_items i join meetings m on m.id = i.meeting_id where i.organization_id = ${ctx.org.organizationId} and i.review_status = 'PENDING' and m.deleted_at is null${scopedSql(sql`m.project_id`)}`))[0]!.n : 0;
    const noOwner = this.hasLead(ctx) ? await this.commitments(ctx, { status: 'open', limit: 5 }).then((r) => ({ ...r, items: r.items.filter((c) => !c.ownerMemberId) })) : { total: 0, items: [] };
    const sections = [
      overdue.items.length ? `**Overdue (${overdue.total})**\n${overdue.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      blocked.items.length ? `**Blocked (${blocked.total})**\n${blocked.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      today.items.length ? `**Due today (${today.total})**\n${today.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      soon.items.length ? `**Due tomorrow (${soon.total})**\n${soon.items.map((c) => line(c, !who.owner)).join('\n')}` : null,
      noOwner.items.length ? `**Without an owner**\n${noOwner.items.map((c) => line(c)).join('\n')}` : null,
      review ? `**${review} meeting ${review === 1 ? 'suggestion' : 'suggestions'}** waiting in the [Review center](/review).` : null,
    ].filter(Boolean);
    const all = [...overdue.items, ...blocked.items, ...today.items, ...soon.items, ...noOwner.items];
    return { intent: 'attention', records: all.length + review, refs: dedupe(all.map(cref)),
      text: [who.note, sections.length ? `These need attention ${who.label}, most urgent first:` : `Nothing urgent ${who.label}: nothing is overdue, blocked or due in the next two days.`, ...sections].filter(Boolean).join('\n\n'),
      facts: { scope: who.label, overdue: overdue.items.map(factOf), blocked: blocked.items.map(factOf), dueToday: today.items.map(factOf), dueTomorrow: soon.items.map(factOf), withoutOwner: noOwner.items.map(factOf), pendingReview: review } };
  }

  async project(ctx: Ctx, projectId: string): Promise<ToolResult> {
    const [pr] = await this.rows<{ id: string; name: string; status: string; target: string | null; owner: string | null; department: string | null; team: string | null }>(sql`
      select p.id, p.name, p.status, to_char(p.target_date, 'YYYY-MM-DD') as target, u.display_name as owner, d.name as department, t.name as team
      from projects p left join organization_members om on om.id = p.owner_member_id left join users u on u.id = om.user_id
      left join departments d on d.id = p.department_id left join teams t on t.id = p.team_id
      where p.id = ${projectId} and p.organization_id = ${ctx.org.organizationId}${scopedSql(sql`p.id`)}`);
    if (!pr) return notFoundProject(null);
    const open = await this.commitments(ctx, { projectId, status: 'open', limit: 12 });
    const [counts] = await this.rows<Record<string, number>>(sql`select count(*) filter (where c.status = 'BLOCKED')::int as blocked, count(*) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue, count(*) filter (where c.status = 'COMPLETED')::int as completed from commitments c where ${this.where(ctx, { projectId })}`);
    const risks = (await this.deps.risks(ctx.org.organizationId, { projectId })).filter((r) => r.risk.indicators.some((i) => i.code.startsWith('UPSTREAM')))
      .map((r) => ({ id: r.id, title: r.title, reason: r.risk.indicators.find((i) => i.code.startsWith('UPSTREAM'))!.reason }));
    const decisions = await this.rows<{ id: string; title: string; status: string; day: string }>(sql`select x.id, x.title, x.implementation_status as status, to_char(coalesce(x.decision_date, x.created_at::date), 'YYYY-MM-DD') as day from decisions x where x.project_id = ${projectId} and x.deleted_at is null order by 4 desc limit 3`);
    const behind = counts!.overdue > 0 || (pr.target && pr.target < new Date().toISOString().slice(0, 10) && open.total > 0);
    const text = [
      `**${link(pr.name, `/projects/${pr.id}`)}** · ${pr.status.toLowerCase().replace('_', ' ')}${pr.team ? ` · ${pr.team} team` : ''}${pr.department ? ` · ${pr.department}` : ''}${pr.owner ? ` · owner ${pr.owner}` : ''}${pr.target ? ` · target ${fmtDay(pr.target)}` : ''}`,
      `**${open.total}** open, **${counts!.overdue}** overdue, **${counts!.blocked}** blocked, **${counts!.completed}** completed.${behind ? ' It has overdue work, so it is behind on at least part of its plan.' : ''}`,
      open.items.length ? `**Open commitments**\n${open.items.map((c) => line(c)).join('\n')}` : 'No open commitments.',
      risks.length ? `**Held up by other work**\n${risks.map((r) => `- ${link(r.title, `/commitments/${r.id}`)}: ${r.reason}`).join('\n')}` : null,
      decisions.length ? `**Recent decisions**\n${decisions.map((d) => `- ${d.title} · ${fmtDay(d.day)} · ${d.status.toLowerCase().replace('_', ' ')}`).join('\n')}` : null,
    ].filter(Boolean).join('\n\n');
    return { intent: 'project', records: open.total, refs: [{ type: 'project', id: pr.id, title: pr.name, url: `/projects/${pr.id}` }, ...open.items.map(cref)], text,
      facts: { project: pr, counts: { open: open.total, ...counts }, open: open.items.map(factOf), heldUp: risks, decisions } };
  }

  async projects(ctx: Ctx): Promise<ToolResult> {
    const rows = await this.rows<{ id: string; name: string; target: string | null; open: number; overdue: number; blocked: number }>(sql`
      select p.id, p.name, to_char(p.target_date, 'YYYY-MM-DD') as target,
        count(c.id) filter (where c.status in ${OPEN})::int as open, count(c.id) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked
      from projects p left join commitments c on c.project_id = p.id and c.deleted_at is null
      where p.organization_id = ${ctx.org.organizationId} and p.deleted_at is null${scopedSql(sql`p.id`)} group by p.id order by 5 desc, 6 desc, p.name`);
    const today = new Date().toISOString().slice(0, 10);
    const behind = rows.filter((r) => r.overdue > 0 || r.blocked > 0 || (r.target && r.target < today && r.open > 0));
    const text = behind.length
      ? `${plural(behind.length, 'project')} ${behind.length === 1 ? 'is' : 'are'} behind or at risk (overdue or blocked work, or past the target date with work open):\n${behind.map((r) => `- ${link(r.name, `/projects/${r.id}`)} · ${r.overdue} overdue · ${r.blocked} blocked · ${r.open} open${r.target ? ` · target ${fmtDay(r.target)}` : ''}`).join('\n')}`
      : rows.length ? `None of your ${plural(rows.length, 'project')} has overdue or blocked work right now.` : "There are no projects you can see yet.";
    return { intent: 'projects', records: behind.length, refs: behind.map((r) => ({ type: 'project' as const, id: r.id, title: r.name, url: `/projects/${r.id}` })), text, facts: { projects: rows, behind: behind.map((r) => r.name) } };
  }

  async commitment(ctx: Ctx, id: string): Promise<ToolResult> {
    const [c] = await this.rows<CRow & { description: string | null; condition: string | null; quote: string | null; speaker: string | null; meetingTitle: string | null; meetingId: string | null; comments: number; lastComment: string | null; evidence: number }>(sql`
      select c.id, c.title, c.status, to_char(c.deadline, 'YYYY-MM-DD') as deadline, c.priority, u.display_name as "ownerName", c.owner_member_id as "ownerMemberId",
        p.id as "projectId", p.name as "projectName", c.description, c.condition, i.evidence_text as quote, i.speaker, m.title as "meetingTitle", m.id as "meetingId",
        (select h.reason from commitment_status_history h where h.commitment_id = c.id and h.to_status = 'BLOCKED' order by h.created_at desc limit 1) as "blockedReason",
        case when c.status in ${OPEN} and c.deadline < current_date then current_date - c.deadline end as "daysOverdue",
        (select count(*)::int from commitment_comments cm where cm.commitment_id = c.id) as comments,
        (select cm.body from commitment_comments cm where cm.commitment_id = c.id order by cm.created_at desc limit 1) as "lastComment",
        (select count(*)::int from commitment_evidence e where e.commitment_id = c.id) as evidence
      from commitments c join projects p on p.id = c.project_id
      left join organization_members om on om.id = c.owner_member_id left join users u on u.id = om.user_id
      left join extracted_items i on i.id = c.source_item_id left join meetings m on m.id = c.meeting_id
      where c.id = ${id} and ${this.where(ctx, {})}`);
    if (!c) return { intent: 'commitment', records: 0, refs: [], facts: { found: false }, text: "I couldn't find that commitment among the work you can see." };
    const links = await this.deps.links(ctx.org.organizationId, id).catch(() => null);
    const mine = c.ownerMemberId === ctx.org.memberId;
    const next = c.status === 'CONFIRMED' ? 'Start it with **Start work** on the commitment page when you begin.'
      : c.status === 'IN_PROGRESS' ? 'When it is done, add evidence (a link or note) and choose **Mark completed**.'
      : c.status === 'BLOCKED' ? "It's blocked. When the blocker clears, choose **Start work** again." : null;
    const text = [
      `**${link(c.title, `/commitments/${c.id}`)}**`,
      `- Owner: ${c.ownerName ?? 'nobody yet'}${mine ? ' (you)' : ''}\n- Project: ${c.projectName}\n- Deadline: ${fmtDay(c.deadline)}${c.daysOverdue ? `, **${c.daysOverdue} days overdue**` : ''}\n- Status: ${STATUS_LABEL[c.status]}${c.blockedReason && c.status === 'BLOCKED' ? `, “${c.blockedReason}”` : ''}\n- Priority: ${c.priority.toLowerCase()}`,
      c.description ? `**Description:** ${c.description}` : null,
      c.condition ? `**Condition:** ${c.condition}` : null,
      c.quote ? `**Where it was agreed:** ${c.speaker ? `${c.speaker} said ` : ''}“${c.quote}”${c.meetingTitle ? ` in ${link(c.meetingTitle, `/meetings/${c.meetingId}`)}` : ''}.` : 'It was added by hand, not from a meeting.',
      links?.upstream.length ? `**Waits for:** ${links.upstream.map((u) => `${u.title} (${STATUS_LABEL[u.status]}, ${u.ownerName ?? 'no owner'})`).join('; ')}` : null,
      links?.downstream.length ? `**Other work waiting on it:** ${links.downstream.map((d) => d.title).join('; ')}` : null,
      links?.risk && links.risk.level !== 'LOW' && links.risk.level !== 'UNKNOWN' ? `**Risk (${links.risk.level.toLowerCase()}):** ${links.risk.indicators.map((i) => i.reason).join(' ')}` : null,
      `${plural(c.comments, 'comment')} and ${plural(c.evidence, 'piece', 'pieces')} of evidence so far.${c.lastComment ? ` Latest comment: “${c.lastComment.slice(0, 200)}”` : ''}`,
      mine && next ? `**Next step:** ${next}` : null,
    ].filter(Boolean).join('\n\n');
    return { intent: 'commitment', records: 1, refs: [cref(c), ...(c.meetingId ? [{ type: 'meeting' as const, id: c.meetingId, title: c.meetingTitle ?? 'Meeting', url: `/meetings/${c.meetingId}` }] : [])], text,
      facts: { commitment: factOf(c), description: c.description, condition: c.condition, agreedQuote_untrusted: c.quote, speaker: c.speaker, meeting: c.meetingTitle,
        waitsFor: links?.upstream.map((u) => ({ title: u.title, status: STATUS_LABEL[u.status], owner: u.ownerName })) ?? [], waitingOnIt: links?.downstream.map((d) => d.title) ?? [],
        risk: links?.risk ? { level: links.risk.level, reasons: links.risk.indicators.map((i) => i.reason) } : null, comments: c.comments, evidence: c.evidence, mine } };
  }

  async decisions(ctx: Ctx, p: Parsed, projectId?: string): Promise<ToolResult> {
    const since = p.window === 'week' ? sql` and coalesce(x.decision_date::timestamptz, x.created_at) > now() - interval '7 days'` : p.window === 'month' ? sql` and coalesce(x.decision_date::timestamptz, x.created_at) > now() - interval '30 days'` : sql``;
    const rows = await this.rows<{ id: string; title: string; status: string; day: string; project: string; projectId: string; quote: string | null }>(sql`
      select x.id, x.title, x.implementation_status as status, to_char(coalesce(x.decision_date, x.created_at::date), 'YYYY-MM-DD') as day, p.name as project, p.id as "projectId", x.evidence_text as quote
      from decisions x join projects p on p.id = x.project_id
      where x.organization_id = ${ctx.org.organizationId} and x.deleted_at is null${projectId ? sql` and x.project_id = ${projectId}` : sql``}${since}${scopedSql(sql`x.project_id`)}
      order by 4 desc, x.created_at desc limit 12`);
    const scope = projectId ? `for ${rows[0]?.project ?? 'this project'}` : ctx.portal === 'admin' ? `across ${ctx.orgName}` : ctx.portal === 'manager' ? 'in your departments and teams' : "in your teams' projects";
    const when = p.window === 'week' ? ' in the last 7 days' : p.window === 'month' ? ' in the last 30 days' : '';
    const text = rows.length
      ? `${plural(rows.length, 'decision')} recorded ${scope}${when}${rows.length === 12 ? ' (latest 12)' : ''}:\n${rows.map((d) => `- **${d.title}** · ${d.project} · ${fmtDay(d.day)} · ${d.status.toLowerCase().replace('_', ' ')}${d.quote ? `\n  Said: “${d.quote}”` : ''}`).join('\n')}\n\nSee [Decisions](/decisions) for links to the work carrying them out.`
      : `No decisions are recorded ${scope}${when}.`;
    return { intent: 'decisions', records: rows.length, refs: [{ type: 'page', title: 'Decisions', url: '/decisions' }], text,
      facts: { scope: scope + when, decisions: rows.map((d) => ({ title: d.title, project: d.project, date: d.day, status: d.status, quote_untrusted: d.quote })) } };
  }

  /** Up to 3 lines whose meaning is close to the question, within the caller's scope; [] if the model is unavailable. */
  private async similarLines(ctx: Ctx, terms: string, exclude: string[], projectId: string | undefined, since: SQL) {
    const q = await this.composer.embed(terms);
    if (!q) return [];
    const qNorm = Math.sqrt(q.embedding.reduce((a, x) => a + x * x, 0)) || 1;
    const vec = `{${q.embedding.map((x) => Number(x).toFixed(6)).join(',')}}`;
    const rows = await this.rows<{ meetingId: string; meeting: string; project: string; documentId: string; line: number; text: string; score: number }>(sql`
      select * from (
        select m.id as "meetingId", m.title as meeting, p.name as project, l.document_id as "documentId", l.line_number as line, l.text,
               (select sum(a * b) from unnest(l.embedding, ${vec}::real[]) as t(a, b)) / nullif(l.embedding_norm * ${qNorm}, 0) as score
        from transcript_lines l
        join meetings m on m.id = l.meeting_id and m.deleted_at is null
        join projects p on p.id = m.project_id
        where l.organization_id = ${ctx.org.organizationId} and l.embedding_model = ${q.model} and l.embedding_norm is not null
          ${projectId ? sql`and m.project_id = ${projectId}` : sql``}${since}${scopedSql(sql`m.project_id`)}
      ) s where score >= ${SIMILARITY_FLOOR}
      order by score desc limit 6`);
    return rows.filter((r) => !exclude.includes(`${r.documentId}:${r.line}`)).slice(0, 3);
  }

  /**
   * Searches what was said in meetings the caller can see (full-text, with stemming), plus decisions
   * whose wording matches. Quotes are shown verbatim and linked to the exact transcript line.
   */
  async search(ctx: Ctx, terms: string, p: Parsed, projectId?: string): Promise<ToolResult> {
    const since = p.window === 'week' ? sql` and m.meeting_date > now() - interval '7 days'` : p.window === 'month' ? sql` and m.meeting_date > now() - interval '30 days'` : sql``;
    const query = sql`websearch_to_tsquery('english', ${terms})`;
    const clip = (t: string) => (t.length > 260 ? `${t.slice(0, 257).trimEnd()}…` : t);
    const hits = await this.rows<{ meetingId: string; meeting: string; date: string; project: string; documentId: string; line: number; text: string }>(sql`
      select m.id as "meetingId", m.title as meeting, to_char(m.meeting_date, 'YYYY-MM-DD') as date, p.name as project,
             l.document_id as "documentId", l.line_number as line, l.text
      from transcript_lines l
      join meetings m on m.id = l.meeting_id and m.deleted_at is null
      join projects p on p.id = m.project_id
      where l.organization_id = ${ctx.org.organizationId} and l.tsv @@ ${query}${projectId ? sql` and m.project_id = ${projectId}` : sql``}${since}${scopedSql(sql`m.project_id`)}
      order by ts_rank(l.tsv, ${query}) desc, m.meeting_date desc, l.line_number
      limit 10`);
    const [{ total, meetings }] = await this.rows<{ total: number; meetings: number }>(sql`
      select count(*)::int as total, count(distinct l.meeting_id)::int as meetings
      from transcript_lines l join meetings m on m.id = l.meeting_id and m.deleted_at is null
      where l.organization_id = ${ctx.org.organizationId} and l.tsv @@ ${query}${projectId ? sql` and m.project_id = ${projectId}` : sql``}${since}${scopedSql(sql`m.project_id`)}`);
    const decisions = await this.rows<{ id: string; title: string; project: string; day: string }>(sql`
      select x.id, x.title, p.name as project, to_char(coalesce(x.decision_date, x.created_at::date), 'YYYY-MM-DD') as day
      from decisions x join projects p on p.id = x.project_id
      where x.organization_id = ${ctx.org.organizationId} and x.deleted_at is null
        and to_tsvector('english', x.title || ' ' || coalesce(x.description, '') || ' ' || coalesce(x.evidence_text, '')) @@ ${query}${projectId ? sql` and x.project_id = ${projectId}` : sql``}${scopedSql(sql`x.project_id`)}
      order by 4 desc limit 5`);
    // Lines close in meaning (e.g. "hiring" ~ "two more engineers"), from the local embedding model when it's
    // available. Same scope filter as above; shown separately so they're never mistaken for exact matches.
    const similar = await this.similarLines(ctx, terms, hits.map((h) => `${h.documentId}:${h.line}`), projectId, since);
    const where = projectId ? ` in ${hits[0]?.project ?? similar[0]?.project ?? 'that project'}'s meetings` : ' in the meetings you can see';
    const when = p.window === 'week' ? ' from the last 7 days' : p.window === 'month' ? ' from the last 30 days' : '';
    const similarBlock = similar.length ? `**${hits.length ? 'Also close in meaning' : 'Close in meaning'}**\n${similar.map((r) => `- ${link(r.meeting, `/meetings/${r.meetingId}`)}, ${link(`line ${r.line}`, `/meetings/${r.meetingId}?doc=${r.documentId}&line=${r.line}`)}: “${clip(r.text)}”`).join('\n')}` : null;
    if (!hits.length && !decisions.length && similar.length) {
      return { intent: 'search', records: similar.length, refs: [...new Map(similar.map((r) => [r.meetingId, { type: 'meeting' as const, id: r.meetingId, title: r.meeting, url: `/meetings/${r.meetingId}` }])).values()],
        facts: { searchedFor: terms, exactMatches: 0, similar: similar.map((r) => ({ meeting: r.meeting, line: r.line, quote_untrusted: r.text })) },
        text: [`I couldn't find the exact words “${terms}”${where}${when}, but these lines are close in meaning:`, similarBlock, 'These are quotes from the transcripts, not confirmed commitments.'].join('\n\n') };
    }
    if (!hits.length && !decisions.length) {
      return { intent: 'search', records: 0, refs: [{ type: 'page', title: 'Meetings', url: '/meetings' }],
        facts: { searchedFor: terms, found: 0 },
        text: `I couldn't find “${terms}”${where}${when}. Try other words for it, or open [Meetings](/meetings) to read a transcript.` };
    }
    const byMeeting = new Map<string, typeof hits>();
    for (const h of hits) byMeeting.set(h.meetingId, [...(byMeeting.get(h.meetingId) ?? []), h]);
    const blocks = [...byMeeting.values()].map((rows) => {
      const m = rows[0]!;
      return `**${link(m.meeting, `/meetings/${m.meetingId}`)}** · ${m.project} · ${fmtDay(m.date)}\n${rows.map((r) => `- ${link(`Line ${r.line}`, `/meetings/${r.meetingId}?doc=${r.documentId}&line=${r.line}`)}: “${clip(r.text)}”`).join('\n')}`;
    });
    const head = total
      ? `“${terms}” comes up in ${plural(total, 'line')} across ${plural(meetings, 'meeting')}${where}${when}${total > hits.length ? `. The ${hits.length} closest matches` : ''}:`
      : `“${terms}” isn't in any transcript${where}${when}, but it matches recorded decisions.`;
    const text = [head, ...blocks,
      similarBlock,
      decisions.length ? `**Matching decisions**\n${decisions.map((d) => `- **${d.title}** · ${d.project} · ${fmtDay(d.day)}`).join('\n')}\n\nSee [Decisions](/decisions).` : null,
      hits.length ? 'These are quotes from the transcripts, not confirmed commitments.' : null,
    ].filter(Boolean).join('\n\n');
    const refs: AssistantReference[] = [...byMeeting.values()].map((r) => ({ type: 'meeting' as const, id: r[0]!.meetingId, title: r[0]!.meeting, url: `/meetings/${r[0]!.meetingId}` }));
    if (decisions.length) refs.push({ type: 'page', title: 'Decisions', url: '/decisions' });
    return { intent: 'search', records: hits.length + decisions.length, refs, text,
      facts: { searchedFor: terms, totalLines: total, meetings, similar: similar.map((r) => ({ meeting: r.meeting, line: r.line, quote_untrusted: r.text })), shown: hits.map((h) => ({ meeting: h.meeting, date: h.date, line: h.line, quote_untrusted: h.text })), decisions: decisions.map((d) => ({ title: d.title, project: d.project, date: d.day })) } };
  }

  async meeting(ctx: Ctx, projectId?: string): Promise<ToolResult> {
    const [m] = await this.rows<{ id: string; title: string; date: string; project: string; participants: string[] }>(sql`
      select m.id, m.title, to_char(m.meeting_date, 'YYYY-MM-DD') as date, p.name as project,
        coalesce((select array_agg(mp.display_name order by mp.display_name) from meeting_participants mp where mp.meeting_id = m.id), '{}') as participants
      from meetings m join projects p on p.id = m.project_id
      where m.organization_id = ${ctx.org.organizationId} and m.deleted_at is null${projectId ? sql` and m.project_id = ${projectId}` : sql``}${scopedSql(sql`m.project_id`)}
      order by m.meeting_date desc limit 1`);
    if (!m) return { intent: 'meeting', records: 0, refs: [], facts: { found: false }, text: projectId ? 'There are no meetings recorded for that project yet.' : "There are no meetings you can see yet." };
    const items = await this.rows<{ type: string; description: string; owner: string | null; deadline: string | null; status: string; quote: string }>(sql`
      select i.type, coalesce(c.title, d.title, i.description) as description, u.display_name as owner, coalesce(to_char(c.deadline, 'YYYY-MM-DD'), to_char(i.deadline_resolved, 'YYYY-MM-DD')) as deadline, i.review_status as status, i.evidence_text as quote
      from extracted_items i left join commitments c on c.source_item_id = i.id left join decisions d on d.source_item_id = i.id
      left join organization_members om on om.id = coalesce(c.owner_member_id, i.owner_member_id) left join users u on u.id = om.user_id
      where i.meeting_id = ${m.id} order by i.line_number nulls last`);
    const confirmed = items.filter((i) => i.status === 'CONFIRMED');
    const commits = confirmed.filter((i) => i.type.includes('COMMITMENT'));
    const decisions = confirmed.filter((i) => i.type === 'DECISION');
    const blockers = confirmed.filter((i) => i.type === 'BLOCKER' || i.type === 'DEPENDENCY');
    const pending = items.filter((i) => i.status === 'PENDING').length;
    const text = [
      `**${link(m.title, `/meetings/${m.id}`)}** · ${m.project} · ${fmtDay(m.date)}${m.participants.length ? ` · ${m.participants.join(', ')}` : ''}`,
      commits.length ? `**Commitments confirmed (${commits.length})**\n${commits.map((i) => `- ${i.description} · ${i.owner ?? 'no owner'} · ${i.deadline ? `due ${fmtDay(i.deadline)}` : 'no deadline'}`).join('\n')}` : 'No commitments from it have been confirmed yet.',
      decisions.length ? `**Decisions (${decisions.length})**\n${decisions.map((i) => `- ${i.description}`).join('\n')}` : null,
      blockers.length ? `**Blockers and dependencies raised**\n${blockers.map((i) => `- ${i.description}`).join('\n')}` : null,
      pending ? `${plural(pending, 'suggestion')} from this meeting ${pending === 1 ? 'is' : 'are'} still waiting for review${this.hasLead(ctx) ? ' in the [Review center](/review)' : ''}; I've only summarized what was confirmed.` : null,
    ].filter(Boolean).join('\n\n');
    return { intent: 'meeting', records: confirmed.length, refs: [{ type: 'meeting', id: m.id, title: m.title, url: `/meetings/${m.id}` }], text,
      facts: { meeting: { title: m.title, project: m.project, date: m.date, participants: m.participants }, confirmedCommitments: commits.map((i) => ({ what: i.description, owner: i.owner, deadline: i.deadline })),
        decisions: decisions.map((i) => i.description), blockers: blockers.map((i) => i.description), pendingSuggestions: pending, quotes_untrusted: confirmed.slice(0, 8).map((i) => i.quote) } };
  }

  async departments(ctx: Ctx): Promise<ToolResult> {
    if (ctx.portal === 'employee') return this.managementOnly('A department comparison', ctx);
    const rows = await this.rows<{ id: string; name: string; open: number; overdue: number; blocked: number }>(sql`
      select d.id, d.name, count(c.id) filter (where c.status in ${OPEN})::int as open, count(c.id) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked
      from departments d left join projects p on p.department_id = d.id and p.deleted_at is null left join commitments c on c.project_id = p.id and c.deleted_at is null
      where d.organization_id = ${ctx.org.organizationId}${scopedSql(sql`d.id`, 'departmentIds')} group by d.id order by 3 desc, 4 desc, d.name`);
    if (!rows.length) return { intent: 'departments', records: 0, refs: [], facts: { departments: [] }, text: 'There are no departments you can see yet. Admins create them in Settings → Departments & teams.' };
    const top = rows[0]!;
    const tie = rows.filter((r) => r.open === top.open).length > 1;
    const text = [
      ctx.portal === 'manager' && !ctx.org.scope.all ? 'This compares the departments you manage.' : null,
      top.open === 0 ? 'No department has pending commitments right now.' : tie ? `Several departments are tied with **${top.open}** pending commitments.` : `**${top.name}** has the most pending commitments: **${top.open}** (${top.overdue} overdue, ${top.blocked} blocked).`,
      `**By department**\n${rows.map((r) => `- ${r.name}: ${r.open} pending, ${r.overdue} overdue, ${r.blocked} blocked`).join('\n')}`,
    ].filter(Boolean).join('\n\n');
    return { intent: 'departments', records: rows.length, refs: [{ type: 'page', title: 'Analytics', url: '/analytics' }], text, facts: { departments: rows.map(({ id: _i, ...r }) => r) } };
  }

  async teams(ctx: Ctx): Promise<ToolResult> {
    if (ctx.portal === 'employee') return this.managementOnly('A comparison of teams', ctx);
    const rows = await this.rows<{ name: string; members: number; open: number; overdue: number; blocked: number }>(sql`
      select t.name, (select count(*)::int from team_members tm where tm.team_id = t.id) as members,
        count(c.id) filter (where c.status in ${OPEN})::int as open, count(c.id) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked
      from teams t left join projects p on p.team_id = t.id and p.deleted_at is null left join commitments c on c.project_id = p.id and c.deleted_at is null
      where t.organization_id = ${ctx.org.organizationId}${scopedSql(sql`t.id`, 'teamIds')} group by t.id order by 4 desc, 5 desc, 3 desc, t.name`);
    const needing = rows.filter((r) => r.overdue > 0 || r.blocked > 0);
    const text = !rows.length ? 'There are no teams you can see yet.' : [
      needing.length ? `${plural(needing.length, 'team')} need${needing.length === 1 ? 's' : ''} attention because of overdue or blocked work:\n${needing.map((r) => `- **${r.name}**: ${r.overdue} overdue, ${r.blocked} blocked, ${r.open} open`).join('\n')}` : 'No team has overdue or blocked work right now.',
      `**All teams**\n${rows.map((r) => `- ${r.name} (${plural(r.members, 'person', 'people')}): ${r.open} open, ${r.overdue} overdue, ${r.blocked} blocked`).join('\n')}`,
      'Counts come from projects linked to each team.',
    ].join('\n\n');
    return { intent: 'teams', records: rows.length, refs: [{ type: 'page', title: 'Dashboard', url: '/' }], text, facts: { teams: rows } };
  }

  async teamProgress(ctx: Ctx): Promise<ToolResult> {
    if (ctx.portal === 'employee') return this.managementOnly("Your team's individual progress", ctx);
    const rows = await this.rows<{ id: string; name: string; open: number; overdue: number; blocked: number; done30: number }>(sql`
      select om.id, u.display_name as name,
        count(c.id) filter (where c.status in ${OPEN})::int as open, count(c.id) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked, count(c.id) filter (where c.status = 'COMPLETED' and c.completed_at > now() - interval '30 days')::int as done30
      from organization_members om join users u on u.id = om.user_id
      left join commitments c on c.owner_member_id = om.id and c.deleted_at is null and c.status not in ('DRAFT','REJECTED')${scopedSql(sql`c.project_id`)}
      where om.organization_id = ${ctx.org.organizationId} and om.status = 'ACTIVE' and om.id <> ${ctx.org.memberId}${scopedSql(sql`om.id`, 'memberIds')}
      group by om.id, u.display_name order by 4 desc, 3 desc, u.display_name`);
    const text = !rows.length ? 'Nobody is assigned to your teams yet.' : [
      `Progress ${ctx.portal === 'admin' ? `across ${ctx.orgName}` : 'in your teams'} (counts, not scores; overdue work often waits on someone else):`,
      rows.map((r) => `- **${r.name}**: ${r.open} open, ${r.overdue} overdue, ${r.blocked} blocked, ${r.done30} completed in 30 days`).join('\n'),
    ].join('\n\n');
    return { intent: 'team_progress', records: rows.length, refs: [{ type: 'page', title: 'Dashboard', url: '/' }], text, facts: { people: rows.map(({ id: _i, ...r }) => r) } };
  }

  async notificationsFor(ctx: Ctx): Promise<ToolResult> {
    const list = (await this.notifications.list(ctx.org, ctx.user, { filter: 'all' })).slice(0, 8);
    const text = list.length ? `Your latest notifications:\n${list.map((n) => `- ${n.readAt ? '' : '**New:** '}${n.title}: ${n.body}`).join('\n')}\n\nAll of them are in [Notifications](/notifications).` : 'You have no notifications yet.';
    return { intent: 'notifications', records: list.length, refs: [{ type: 'page', title: 'Notifications', url: '/notifications' }], text, facts: { notifications: list.map((n) => ({ title: n.title, body: n.body, read: !!n.readAt })) } };
  }

  // ---------- routing ----------

  /** Runs the tools a question needs. Entities are matched only against records the caller can see. */
  async answer(question: string, p: Parsed, ctx: Ctx): Promise<ToolResult> {
    if (p.kind === 'help') return this.help(question, ctx);
    if (p.kind === 'greeting') return greeting(ctx);

    const needsEntities = !['notifications'].includes(p.kind);
    const [projects, members] = needsEntities ? await Promise.all([this.visibleProjects(ctx), this.visibleMembers(ctx)]) : [[], []];
    const proj = pick(mentioned(question, projects, (x) => x.name));
    if (proj.several) return clarify('Which project do you mean?', proj.several.map((x) => ({ title: x.name, url: `/projects/${x.id}` })));
    const projectId = proj.one?.id;
    if (!projectId && p.projectHint && words(p.projectHint).length) return notFoundProject(p.projectHint);
    // People are named by first name or full name, matched only among people the caller can see.
    const qw = new Set(question.toLowerCase().replace(/'s\b/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/));
    const people = members.filter((m) => m.id !== ctx.org.memberId).map((m) => {
      const parts = m.name.toLowerCase().split(/\s+/);
      const score = parts.every((x) => qw.has(x)) ? 2 : qw.has(parts[0]!) && parts[0]!.length >= 3 ? 1 : 0;
      return { item: m, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    const person = pick(people);
    if (p.kind === 'search') return this.search(ctx, p.searchTerms ?? question, p, projectId);
    if (person.several && !projectId) return clarify('Which person do you mean?', person.several.map((x) => ({ title: x.name, url: '/people' })));
    const owner = person.one ? { id: person.one.id, name: person.one.name } : undefined;
    // A specific name we can't match ("what is blocking Q1 Renewals?") must not silently become a broader answer.
    // The reply is the same whether it doesn't exist or is outside the caller's scope.
    if (!projectId && !owner && isSpecific(p.targetHint) && !['help', 'greeting', 'notifications', 'departments', 'teams', 'team_progress', 'attention', 'projects', 'meeting'].includes(p.kind)) {
      const pool = await this.visibleCommitments(ctx, null);
      const hit = pick(mentioned(p.targetHint!, pool, (x) => x.title, 0.5));
      if (hit.one) return this.commitment(ctx, hit.one.id);
      if (!hit.several) return notFoundTarget(p.targetHint!);
    }

    switch (p.kind) {
      case 'summary': return projectId ? this.project(ctx, projectId) : this.summary(ctx, p);
      case 'count': return this.count(ctx, p, { projectId, owner });
      case 'list': case 'due': case 'overdue': return this.list(ctx, p, { projectId, owner });
      case 'blockers': return this.blockers(ctx, p, { projectId, owner });
      case 'attention': return this.attention(ctx, p);
      case 'projects': return this.projects(ctx);
      case 'decisions': return this.decisions(ctx, p, projectId);
      case 'meeting': return this.meeting(ctx, projectId);
      case 'departments': return this.departments(ctx);
      case 'teams': return this.teams(ctx);
      case 'team_progress': return this.teamProgress(ctx);
      case 'notifications': return this.notificationsFor(ctx);
      case 'commitment': {
        const mineOnly = p.subject === 'me' || ctx.portal === 'employee';
        const pool = await this.visibleCommitments(ctx, mineOnly ? ctx.org.memberId : null);
        const hit = pick(mentioned(question, pool, (x) => x.title, 0.5));
        if (hit.one) return this.commitment(ctx, hit.one.id);
        if (hit.several) return clarify('Which commitment do you mean?', hit.several.slice(0, 6).map((x) => ({ title: x.title, url: `/commitments/${x.id}` })));
        if (projectId) return this.project(ctx, projectId);
        const open = pool.filter((x) => ['CONFIRMED', 'IN_PROGRESS', 'BLOCKED'].includes(x.status));
        if (mineOnly && open.length === 1) return this.commitment(ctx, open[0]!.id);
        if (open.length) return clarify(mineOnly ? 'You have several open commitments. Which one should I explain?' : 'Which commitment do you mean?', open.slice(0, 6).map((x) => ({ title: x.title, url: `/commitments/${x.id}` })));
        return { intent: 'commitment', records: 0, refs: [], facts: {}, text: mineOnly ? "You don't have any open commitments right now." : "I couldn't tell which commitment you mean. Try including its title." };
      }
      default: {
        if (projectId) return this.project(ctx, projectId);
        const pool = await this.visibleCommitments(ctx, ctx.portal === 'employee' ? ctx.org.memberId : null);
        const hit = pick(mentioned(question, pool, (x) => x.title, 0.6));
        if (hit.one) return this.commitment(ctx, hit.one.id);
        if (owner) return this.list(ctx, { ...p, kind: 'list', status: 'open' }, { owner });
        const topic = findHelpTopic(question);
        if (topic && /\b(how|where|can i|what is|explain)\b/i.test(question)) return this.help(question, ctx);
        return unknown(ctx);
      }
    }
  }
}

function dedupe(refs: AssistantReference[]) {
  const seen = new Set<string>();
  return refs.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
}

function clarify(prompt: string, options: { title: string; url: string }[]): ToolResult {
  return { intent: 'clarify', clarify: true, records: options.length, refs: options.map((o) => ({ type: o.url.startsWith('/projects') ? 'project' as const : 'commitment' as const, title: o.title, url: o.url })),
    facts: { options: options.map((o) => o.title) }, text: `${prompt}\n${options.map((o) => `- ${link(o.title, o.url)}`).join('\n')}\n\nReply with the name, or open one directly.` };
}

function notFoundTarget(hint: string): ToolResult {
  return { intent: 'not_found', records: 0, refs: [{ type: 'page', title: 'Projects', url: '/projects' }], facts: { found: false },
    text: `I couldn't find a project, commitment or person matching “${hint.replace(/[*_[\]()]/g, '')}” among what you can access. Check the name in [Projects](/projects), or ask about your own work, e.g. **"What is blocking my team?"**`,
  };
}

/** Same wording whether the project doesn't exist or is outside the caller's scope. */
function notFoundProject(hint: string | null): ToolResult {
  return { intent: 'project', records: 0, refs: [{ type: 'page', title: 'Projects', url: '/projects' }], facts: { found: false },
    text: `I couldn't find a project${hint ? ` called “${hint.replace(/[*_[\]()]/g, '')}”` : ''} among the projects you can access. Check the name in [Projects](/projects).` };
}

export function suggestionsFor(portal: Portal): string[] {
  if (portal === 'admin') return ['How many commitments are overdue?', 'Which department has the most pending commitments?', 'Show all high-risk blockers', 'What decisions were made this week?', 'Which projects are falling behind schedule?', 'What was said about the release in our meetings?', "Give me a summary of the company's progress", 'Which teams need management attention?'];
  if (portal === 'manager') return ["Show all pending commitments assigned to my team", "Which of my team's commitments are due tomorrow?", 'Which commitments require my attention?', 'Summarize our latest team meeting', 'What was said about the release in our meetings?', 'Show the progress of my team', 'What is blocking my team?', 'How do I assign a commitment?'];
  return ['What tasks are assigned to me?', 'Which commitments are due this week?', 'Explain my assigned commitment', 'What is blocking my task?', 'What is the current status of my work?', 'What was said about the release in our meetings?', 'How do I update my commitment status?', 'How do I upload completion evidence?'];
}

function greeting(ctx: Ctx): ToolResult {
  return { intent: 'greeting', records: 0, refs: [], facts: {}, text: `Hi ${ctx.firstName}! Ask me about ${ctx.portal === 'employee' ? 'your assigned work, deadlines and project updates' : ctx.portal === 'manager' ? "your team's commitments, deadlines and blockers" : "your organization's progress, commitments and risks"}, or how to do something in WorkTrace. For example: **"${suggestionsFor(ctx.portal)[0]}"**` };
}

function unknown(ctx: Ctx): ToolResult {
  const s = suggestionsFor(ctx.portal).slice(0, 4);
  return { intent: 'unknown', clarify: true, records: 0, refs: [], facts: {}, text: `I'm not sure what you'd like to know. I can answer questions about your WorkTrace data and explain how to use WorkTrace. For example:\n${s.map((x) => `- ${x}`).join('\n')}` };
}

export { parse };
