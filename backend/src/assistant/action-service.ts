import { ConflictException, ForbiddenException, GoneException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { assistantActions, assistantConversations, assistantMessages, type AssistantActionPayload, type AssistantReference } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CommitmentsService, TRANSITIONS } from '../commitments/commitments.js';
import { hasRole } from '../common/security/roles.js';
import { scopedSql, type ScopedOrg } from '../common/scope.js';
import type { AuthUser, OrgContext } from '../common/security/decorators.js';
import { EventsService } from '../events/events.js';
import { localClock, reminderConfig } from '../reminders/reminders.js';
import { resolveDate, type ActionRequest, type ActionType } from './actions.js';
import { mentioned, pick } from './intents.js';
import { fmtDay, type Ctx, type ToolResult } from './tools.js';

const EXPIRY_MINUTES = 10;
const STATUS_LABEL: Record<string, string> = { CONFIRMED: 'not started', IN_PROGRESS: 'in progress', BLOCKED: 'blocked', COMPLETED: 'completed', CANCELLED: 'cancelled' };
const TARGET_STATUS: Partial<Record<ActionType, string>> = { complete: 'COMPLETED', start: 'IN_PROGRESS', block: 'BLOCKED' };
const VERB: Record<ActionType, string> = { complete: 'mark it completed', start: 'mark it in progress', block: 'mark it blocked', deadline: 'move its deadline', comment: 'comment on it' };

export interface ProposedAction { id: string; type: ActionType; summary: string; status: string; expiresAt: string; result: string | null; commitment: { id: string; title: string } }

interface Target { id: string; title: string; status: string; deadline: string | null; ownerMemberId: string | null; ownerName: string | null; version: number }

const q = (s: string) => `“${s.replace(/[“”]/g, '"')}”`;
const link = (t: Target) => `[${t.title.replace(/[[\]]/g, '')}](/commitments/${t.id})`;

/** Proposes changes from chat and carries them out only after the same person confirms. */
@Injectable()
export class AssistantActionsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly commitments: CommitmentsService, private readonly audit: AuditService, private readonly events: EventsService) {}

  private async candidates(ctx: Ctx): Promise<Target[]> {
    return (await this.db.execute(sql`
      select c.id, c.title, c.status, to_char(c.deadline, 'YYYY-MM-DD') as deadline, c.owner_member_id as "ownerMemberId", u.display_name as "ownerName", c.version
      from commitments c left join organization_members m on m.id = c.owner_member_id left join users u on u.id = m.user_id
      where c.organization_id = ${ctx.org.organizationId} and c.deleted_at is null and c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED','COMPLETED')${scopedSql(sql`c.project_id`)}
      order by (c.owner_member_id = ${ctx.org.memberId}) desc nulls last, c.deadline nulls last limit 500`)).rows as unknown as Target[];
  }

  /** Works out which commitment is meant, asks when it can't tell, and refuses what the person may not do. */
  async propose(ctx: Ctx, req: ActionRequest, conversationId: string, recentCommitmentIds: string[]): Promise<ToolResult & { actions: ProposedAction[] }> {
    const none = (text: string, intent = 'action:clarify'): ToolResult & { actions: ProposedAction[] } => ({ intent, clarify: true, records: 0, refs: [], facts: {}, text, actions: [] });
    const all = await this.candidates(ctx);
    const open = all.filter((c) => c.status !== 'COMPLETED');
    let target: Target | undefined;
    if (req.target) {
      const pool = req.type === 'start' ? all : req.type === 'comment' ? all : open;
      const hit = pick(mentioned(req.target, pool, (x) => x.title, 0.5));
      if (hit.several) {
        const mine = hit.several.filter((c) => c.ownerMemberId === ctx.org.memberId);
        if (mine.length === 1) target = mine[0];
        else return { ...none(`More than one commitment matches ${q(req.target)}. Which one do you mean?\n${hit.several.slice(0, 8).map((c) => `- ${link(c)} · ${c.ownerName ?? 'no owner'}`).join('\n')}`), refs: hit.several.slice(0, 8).map((c) => ({ type: 'commitment', id: c.id, title: c.title, url: `/commitments/${c.id}` })) };
      } else target = hit.one;
      if (!target) return none(`I couldn't find a commitment matching ${q(req.target)} among what you can access. Check the name in [Commitments](/commitments).`, 'action:not_found');
    } else {
      const recent = recentCommitmentIds.map((id) => all.find((c) => c.id === id)).filter((c): c is Target => !!c);
      if (recent.length === 1) target = recent[0];
      else {
        const mine = open.filter((c) => c.ownerMemberId === ctx.org.memberId);
        if (mine.length === 1) target = mine[0];
        else {
          const list = (recent.length ? recent : mine).slice(0, 8);
          return { ...none(list.length
            ? `Which commitment should I ${VERB[req.type]}? Name it, for example **"${sentence(req, list[0]!.title)}"**:\n${list.map((c) => `- ${link(c)}`).join('\n')}`
            : `Which commitment should I ${VERB[req.type]}? Name it, for example **"${sentence(req, 'the login page')}"**.`),
            refs: list.map((c) => ({ type: 'commitment', id: c.id, title: c.title, url: `/commitments/${c.id}` })) };
        }
      }
    }
    const t = target!;
    const ref: AssistantReference = { type: 'commitment', id: t.id, title: t.title, url: `/commitments/${t.id}` };
    const lead = hasRole(ctx.org.role, 'TEAM_LEAD');
    const owner = t.ownerMemberId === ctx.org.memberId;
    const refuse = (text: string) => ({ ...none(text, 'action:not_permitted'), refs: [ref] });

    let payload: AssistantActionPayload; let summary: string;
    if (req.type === 'comment') {
      if (!hasRole(ctx.org.role, 'EMPLOYEE')) return refuse('Your access is view-only, so you can read comments but not add them.');
      const body = (req.text ?? '').trim();
      if (!body) return { ...none(`What should the comment on ${link(t)} say?`), refs: [ref] };
      if (body.length > 4000) return { ...none('Comments can be up to 4,000 characters.'), refs: [ref] };
      payload = { body }; summary = `Add a comment to ${q(t.title)}: ${q(body.length > 200 ? `${body.slice(0, 200)}…` : body)}`;
    } else if (req.type === 'deadline') {
      if (!lead) return refuse(`Only a team lead or manager can move a deadline. Ask ${t.ownerMemberId && !owner ? 'your manager' : 'your team lead'} to change it, or add a comment on ${link(t)} explaining the new date.`);
      if (t.status === 'COMPLETED') return refuse(`${link(t)} is already completed, so its deadline can't be moved.`);
      const today = localClock(new Date(), reminderConfig().timeZone).day;
      const day = req.when ? resolveDate(req.when, today) : null;
      if (!day) return { ...none(`I couldn't tell which date you mean by ${q(req.when ?? '')}. Say a date such as **24 Dec**, **Friday** or **in 3 days**.`), refs: [ref] };
      if (day < today) return { ...none(`${fmtDay(day)} is in the past. Choose a date from today onwards.`), refs: [ref] };
      if (day === t.deadline) return { ...none(`${link(t)} is already due ${fmtDay(day)}.`, 'action:no_change'), refs: [ref] };
      payload = { deadline: day, fromDeadline: t.deadline };
      summary = `Move the deadline of ${q(t.title)} ${t.deadline ? `from ${fmtDay(t.deadline)} ` : ''}to ${fmtDay(day)}`;
    } else {
      if (!owner && !lead) return refuse(`Only ${t.ownerName ?? 'the owner'} (the owner) or a team lead can change the status of ${link(t)}.`);
      const to = TARGET_STATUS[req.type]!;
      if (t.status === to) return { ...none(`${link(t)} is already ${STATUS_LABEL[to]}.`, 'action:no_change'), refs: [ref] };
      if (!TRANSITIONS[t.status as keyof typeof TRANSITIONS]?.includes(to as never)) {
        return refuse(`${link(t)} is ${STATUS_LABEL[t.status] ?? t.status.toLowerCase()}, so it can't be marked ${STATUS_LABEL[to]} from here. Open it to change its status.`);
      }
      const reopening = t.status === 'COMPLETED' || t.status === 'CANCELLED';
      if ((to === 'BLOCKED' || reopening) && !req.text) {
        return { ...none(to === 'BLOCKED'
          ? `What is blocking ${link(t)}? Say it like **"Mark ${t.title} as blocked because we're waiting for the API keys"**.`
          : `Reopening ${link(t)} needs a short reason. Say it like **"Start ${t.title} because the client asked for changes"**.`), refs: [ref] };
      }
      payload = { to, fromStatus: t.status, ...(req.text ? { reason: req.text.slice(0, 1000) } : {}) };
      summary = req.type === 'complete' ? `Mark ${q(t.title)} as completed (it's ${STATUS_LABEL[t.status]} now)`
        : req.type === 'start' ? `Mark ${q(t.title)} as in progress (it's ${STATUS_LABEL[t.status]} now)`
        : `Mark ${q(t.title)} as blocked: ${q(req.text!)}`;
    }

    const [a] = await this.db.insert(assistantActions).values({
      organizationId: ctx.org.organizationId, memberId: ctx.org.memberId, conversationId, type: req.type, commitmentId: t.id, commitmentVersion: t.version,
      payload, summary, expiresAt: new Date(Date.now() + EXPIRY_MINUTES * 60_000),
    }).returning();
    // The change itself is shown on the confirmation card; the text says what will happen and when it lapses.
    const text = `I can do this for you. Nothing changes until you press **Confirm** below, and the request lapses in ${EXPIRY_MINUTES} minutes.`;
    return { intent: `action:${req.type}`, records: 0, refs: [ref], facts: {}, text, actions: [view(a!, t.title)] };
  }

  async attach(actionIds: string[], messageId: string) {
    if (actionIds.length) await this.db.update(assistantActions).set({ messageId }).where(inArray(assistantActions.id, actionIds));
  }

  /** Proposals shown with each message, so a reopened conversation still has its buttons (or outcomes). */
  async forMessages(messageIds: string[]): Promise<Map<string, ProposedAction[]>> {
    const out = new Map<string, ProposedAction[]>();
    if (!messageIds.length) return out;
    const rows = await this.db.select({ a: assistantActions, title: sql<string>`(select title from commitments where id = ${assistantActions.commitmentId})` })
      .from(assistantActions).where(inArray(assistantActions.messageId, messageIds));
    for (const r of rows) out.set(r.a.messageId!, [...(out.get(r.a.messageId!) ?? []), view(r.a, r.title)]);
    return out;
  }

  private async mine(org: OrgContext, id: string) {
    const [a] = await this.db.select().from(assistantActions)
      .where(and(eq(assistantActions.id, id), eq(assistantActions.memberId, org.memberId), eq(assistantActions.organizationId, org.organizationId))).limit(1);
    if (!a) throw new NotFoundException({ code: 'ACTION_NOT_FOUND', message: 'That request no longer exists.' });
    return a;
  }

  private async decide(id: string, status: 'EXECUTED' | 'CANCELLED' | 'EXPIRED' | 'FAILED', result: string) {
    // Only a pending proposal can be decided, and only once (two clicks can't both run it).
    const rows = await this.db.update(assistantActions).set({ status, result, decidedAt: new Date() })
      .where(and(eq(assistantActions.id, id), eq(assistantActions.status, 'PROPOSED'))).returning({ id: assistantActions.id });
    return rows.length === 1;
  }

  private async reply(conversationId: string, content: string, refs: AssistantReference[], intent: string) {
    const [m] = await this.db.insert(assistantMessages).values({ conversationId, role: 'assistant', content, references: refs, intents: [intent], composer: 'verified' }).returning();
    await this.db.update(assistantConversations).set({ updatedAt: new Date() }).where(eq(assistantConversations.id, conversationId));
    return { id: m!.id, role: 'assistant' as const, content, references: refs, composer: 'verified', createdAt: m!.createdAt };
  }

  /** Runs a confirmed proposal through the normal commitment service, with the confirming request's permissions. */
  async confirm(org: ScopedOrg, user: AuthUser, id: string) {
    const a = await this.mine(org, id);
    if (a.status !== 'PROPOSED') throw new ConflictException({ code: 'ALREADY_DECIDED', message: a.status === 'EXECUTED' ? 'This was already done.' : 'This request was already closed.' });
    if (a.expiresAt < new Date()) {
      await this.decide(a.id, 'EXPIRED', 'Expired before it was confirmed.');
      throw new GoneException({ code: 'ACTION_EXPIRED', message: 'This request expired. Ask again to get a fresh one.' });
    }
    const ref = (title: string): AssistantReference => ({ type: 'commitment', id: a.commitmentId, title, url: `/commitments/${a.commitmentId}` });
    let current: { version: number; title: string };
    try { current = await this.commitments.get(org.organizationId, a.commitmentId); }
    catch { await this.decide(a.id, 'FAILED', 'The commitment is no longer available.'); throw new NotFoundException({ code: 'COMMITMENT_NOT_FOUND', message: 'That commitment is no longer available to you.' }); }
    if (current.version !== a.commitmentVersion) {
      await this.decide(a.id, 'EXPIRED', 'The commitment changed after this was proposed.');
      throw new ConflictException({ code: 'STALE_ACTION', message: 'Someone changed this commitment after I suggested this, so I did nothing. Ask again to get an up-to-date request.' });
    }
    // Claim the proposal before running it, so a double click can't run it twice.
    if (!(await this.decide(a.id, 'EXECUTED', 'Done.'))) throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'This request was already handled.' });
    const orgCtx = org as unknown as OrgContext;
    try {
      if (a.type === 'comment') await this.commitments.comment(org.organizationId, user, a.commitmentId, a.payload.body!);
      else if (a.type === 'deadline') await this.commitments.update(org.organizationId, user, orgCtx, a.commitmentId, { deadline: a.payload.deadline!, version: a.commitmentVersion });
      else await this.commitments.changeStatus(org.organizationId, user, orgCtx, a.commitmentId, { to: a.payload.to as never, reason: a.payload.reason });
    } catch (e) {
      const message = e instanceof HttpException ? ((e.getResponse() as { message?: string }).message ?? e.message) : 'The change could not be made.';
      await this.db.update(assistantActions).set({ status: 'FAILED', result: message }).where(eq(assistantActions.id, a.id));
      await this.reply(a.conversationId, `I couldn't make that change: ${message}`, [ref(current.title)], 'action:failed');
      if (e instanceof HttpException) throw e;
      throw new ForbiddenException({ code: 'ACTION_FAILED', message });
    }
    const done = a.type === 'comment' ? `Done. I added your comment to ${link({ id: a.commitmentId, title: current.title } as Target)}.`
      : a.type === 'deadline' ? `Done. ${link({ id: a.commitmentId, title: current.title } as Target)} is now due ${fmtDay(a.payload.deadline!)}.`
      : `Done. ${link({ id: a.commitmentId, title: current.title } as Target)} is now ${STATUS_LABEL[a.payload.to!]}.`;
    const message = await this.reply(a.conversationId, done, [ref(current.title)], `action:${a.type}:done`);
    await this.audit.record({ organizationId: org.organizationId, actorId: user.id, action: 'assistant.action_confirmed', entityType: 'commitment', entityId: a.commitmentId, metadata: { type: a.type, actionId: a.id } });
    await this.events.publish({ orgId: org.organizationId, kind: 'commitments' });
    const [after] = await this.db.select().from(assistantActions).where(eq(assistantActions.id, a.id));
    return { action: view(after!, current.title), message };
  }

  async cancel(org: ScopedOrg, id: string) {
    const a = await this.mine(org, id);
    if (!(await this.decide(a.id, 'CANCELLED', 'Cancelled.'))) throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'This request was already handled.' });
    const [after] = await this.db.select({ a: assistantActions, title: sql<string>`(select title from commitments where id = ${assistantActions.commitmentId})` }).from(assistantActions).where(eq(assistantActions.id, a.id));
    const message = await this.reply(a.conversationId, 'Okay, I left it as it was.', [], 'action:cancelled');
    return { action: view(after!.a, after!.title), message };
  }
}

function view(a: typeof assistantActions.$inferSelect, title: string): ProposedAction {
  const status = a.status === 'PROPOSED' && a.expiresAt < new Date() ? 'EXPIRED' : a.status;
  return { id: a.id, type: a.type as ActionType, summary: a.summary, status, expiresAt: a.expiresAt.toISOString(), result: a.result, commitment: { id: a.commitmentId, title } };
}

function sentence(req: ActionRequest, title: string) {
  return req.type === 'complete' ? `Mark ${title} as done` : req.type === 'start' ? `Start ${title}` : req.type === 'block' ? `Mark ${title} as blocked because …`
    : req.type === 'deadline' ? `Move the deadline of ${title} to Friday` : `Comment on ${title}: …`;
}
