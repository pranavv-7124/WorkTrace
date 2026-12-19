import {
  Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import type { Response } from 'express';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { assistantConversations, assistantMessages, organizations, users, type AssistantReference } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { currentOrg, type ScopedOrg } from '../common/scope.js';
import { DependenciesModule } from '../graph/dependencies.js';
import { NotificationsModule } from '../notifications/notifications.js';
import { AssistantTools, suggestionsFor, type Ctx } from './tools.js';
import { isFollowUp, parse, type Parsed } from './intents.js';
import { Composer, internalToken } from './compose.js';
import { parseAction } from './actions.js';
import { AssistantActionsService, type ProposedAction } from './action-service.js';
import { CommitmentsModule } from '../commitments/commitments.js';
import type { Portal } from './knowledge.js';

const RETENTION_DAYS = Number(process.env.ASSISTANT_RETENTION_DAYS ?? 90);
const portalOf = (role: string): Portal => (role === 'ORG_ADMIN' ? 'admin' : role === 'MANAGER' || role === 'TEAM_LEAD' ? 'manager' : 'employee');

class AskDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @Length(1, 1000, { message: 'Ask a question of up to 1,000 characters.' })
  message!: string;

  @IsOptional() @IsUUID()
  conversationId?: string;
}

const WELCOME: Record<Portal, string> = {
  admin: "Hello! I can help you understand your organization's progress, commitments and operational risks.",
  manager: "Hello! I can help you manage your team's commitments, deadlines and blockers.",
  employee: 'Hello! I can help you understand your assigned work, deadlines and project updates.',
};

/**
 * The assistant: one backend for every portal. The flow for each question is
 *   verified membership + scope (from the org guard) → deterministic intent → scoped, read-only tools
 *   → verified answer → optional model phrasing (validated) → stored in the caller's own conversation.
 * Nothing in the question can change whose data is read; the model never queries anything itself.
 * Changes ("mark this done") are only proposed; they run after the person confirms them, through the
 * same service methods and permission checks as the normal endpoints (see action-service.ts).
 */
@Injectable()
export class AssistantService {
  constructor(@Inject(DB) private readonly db: Database, private readonly tools: AssistantTools, private readonly composer: Composer, private readonly audit: AuditService, readonly actions: AssistantActionsService) {}

  private org(): ScopedOrg {
    const o = currentOrg();
    if (!o) throw new ForbiddenException({ code: 'ORG_REQUIRED', message: 'Open an organization first.' });
    return o;
  }

  private async ctx(user: AuthUser): Promise<Ctx> {
    const org = this.org();
    const [[o], [u]] = await Promise.all([
      this.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, org.organizationId)),
      this.db.select({ name: users.displayName }).from(users).where(eq(users.id, user.id)),
    ]);
    return { org, user, portal: portalOf(org.role), orgName: o!.name, firstName: u!.name.split(' ')[0]! };
  }

  async welcome(user: AuthUser) {
    const ctx = await this.ctx(user);
    const status = await fetch(`${(process.env.AI_SERVICE_URL ?? `http://127.0.0.1:${process.env.AI_SERVICE_PORT ?? 8000}`).replace(/\/$/, '')}/assistant/status`, { headers: { 'X-Internal-Token': internalToken() }, signal: AbortSignal.timeout(3000) })
      .then((r) => (r.ok ? r.json() as Promise<{ available: boolean; provider: string; model: string | null; detail: string | null }> : null)).catch(() => null);
    return { portal: ctx.portal, welcome: WELCOME[ctx.portal], suggestions: suggestionsFor(ctx.portal), writer: status ?? { available: false, provider: 'none', model: null, detail: "The AI service isn't reachable. Answers still come straight from your data." } };
  }

  /** The caller's own conversations; old ones expire. */
  async conversations() {
    const org = this.org();
    await this.db.delete(assistantConversations).where(and(eq(assistantConversations.memberId, org.memberId), lt(assistantConversations.updatedAt, new Date(Date.now() - RETENTION_DAYS * 86_400_000))));
    return this.db.select({ id: assistantConversations.id, title: assistantConversations.title, updatedAt: assistantConversations.updatedAt,
      messages: sql<number>`(select count(*)::int from assistant_messages m where m.conversation_id = "assistant_conversations"."id")` })
      .from(assistantConversations).where(eq(assistantConversations.memberId, org.memberId)).orderBy(desc(assistantConversations.updatedAt)).limit(50);
  }

  private async own(id: string) {
    const org = this.org();
    const [c] = await this.db.select().from(assistantConversations)
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.memberId, org.memberId), eq(assistantConversations.organizationId, org.organizationId))).limit(1);
    if (!c) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found.' });
    return c;
  }

  async conversation(id: string) {
    const c = await this.own(id);
    const messages = await this.db.select({ id: assistantMessages.id, role: assistantMessages.role, content: assistantMessages.content, references: assistantMessages.references, composer: assistantMessages.composer, createdAt: assistantMessages.createdAt })
      .from(assistantMessages).where(eq(assistantMessages.conversationId, id)).orderBy(asc(assistantMessages.createdAt), asc(assistantMessages.role)).limit(400);
    const actions = await this.actions.forMessages(messages.filter((m) => m.role === 'assistant').map((m) => m.id));
    return { id: c.id, title: c.title, messages: messages.map((m) => ({ ...m, actions: actions.get(m.id) ?? [] })) };
  }

  async remove(id: string) { await this.own(id); await this.db.delete(assistantConversations).where(eq(assistantConversations.id, id)); }
  async clear() { await this.db.delete(assistantConversations).where(eq(assistantConversations.memberId, this.org().memberId)); }

  /** Answers a question, reporting progress through `emit` as it goes. */
  async ask(user: AuthUser, dto: AskDto, emit: (event: string, data: unknown) => void) {
    const ctx = await this.ctx(user);
    const org = ctx.org;
    const conv = dto.conversationId ? await this.own(dto.conversationId)
      : (await this.db.insert(assistantConversations).values({ organizationId: org.organizationId, memberId: org.memberId, title: dto.message.replace(/\s+/g, ' ').slice(0, 80) }).returning())[0]!;
    emit('meta', { conversationId: conv.id, title: conv.title });
    const history = await this.db.select({ role: assistantMessages.role, content: assistantMessages.content, intents: assistantMessages.intents, references: assistantMessages.references })
      .from(assistantMessages).where(eq(assistantMessages.conversationId, conv.id)).orderBy(desc(assistantMessages.createdAt)).limit(8);
    await this.db.insert(assistantMessages).values({ conversationId: conv.id, role: 'user', content: dto.message });

    emit('stage', { label: 'Checking what you can access' });
    let parsed: Parsed = parse(dto.message);
    // Short follow-ups ("and tomorrow?") reuse the previous question's kind, still within the same scope.
    const lastKind = history.find((h) => h.role === 'assistant')?.intents[0];
    if (parsed.kind === 'unknown' && lastKind && isFollowUp(dto.message) && lastKind !== 'unknown' && lastKind !== 'clarify') {
      parsed = { ...parsed, kind: lastKind.startsWith('help') ? 'help' : (lastKind as Parsed['kind']) };
    }

    // Requests to change something ("mark it done") become a proposal the person must confirm.
    const actionRequest = parseAction(dto.message);
    // Questions the rules don't recognise ("anything slipping on my plate?", Hinglish) get a label from the model.
    // The label only picks which scoped tool runs; it can't widen what the person may see.
    let routedBy: string | undefined;
    if (!actionRequest && parsed.kind === 'unknown') {
      emit('stage', { label: 'Working out what you mean' });
      const routed = await this.composer.route(dto.message);
      if (routed) {
        routedBy = routed.by;
        parsed = { ...parsed, kind: (routed.kind === 'project' ? 'summary' : routed.kind) as Parsed['kind'], searchTerms: routed.searchTerms ?? parsed.searchTerms };
      }
    }
    let proposed: ProposedAction[] = [];
    let result;
    if (actionRequest) {
      emit('stage', { label: 'Checking you can make this change' });
      const lastRefs = history.find((h) => h.role === 'assistant')?.references ?? [];
      const recent = lastRefs.filter((r) => r.type === 'commitment' && r.id).map((r) => r.id!);
      const r = await this.actions.propose(ctx, actionRequest, conv.id, recent);
      proposed = r.actions; result = r;
    } else {
      emit('stage', { label: parsed.kind === 'help' ? 'Looking it up in the WorkTrace guide' : 'Looking up your records' });
      result = await this.tools.answer(dto.message, parsed, ctx);
    }

    let text = result.text; let composer = 'verified'; let note: string | undefined;
    // Phrase data answers with the model; help, greetings and clarifications are already exact.
    if (!result.clarify && result.records > 0 && !['help', 'greeting', 'unknown', 'not_permitted', 'action'].includes(result.intent.split(':')[0]!)) {
      emit('stage', { label: 'Writing the answer' });
      const prior = history.slice(0, 6).reverse().map((h) => ({ role: h.role, content: h.content.slice(0, 600) }));
      const c = await this.composer.compose({ question: dto.message, draft: result.text, facts: result.facts, portal: ctx.portal, history: prior });
      ({ text, composer, note } = c);
    }

    // Deliver in small pieces so the interface can show it arriving.
    for (let i = 0; i < text.length; i += 48) emit('delta', { text: text.slice(i, i + 48) });
    const refs: AssistantReference[] = result.refs.slice(0, 12);
    const [msg] = await this.db.insert(assistantMessages).values({ conversationId: conv.id, role: 'assistant', content: text, references: refs, intents: [result.intent], composer }).returning({ id: assistantMessages.id });
    await this.actions.attach(proposed.map((a) => a.id), msg!.id);
    await this.db.update(assistantConversations).set({ updatedAt: new Date() }).where(eq(assistantConversations.id, conv.id));
    // Record what kind of data was looked up and how much, never the question or the records.
    await this.audit.record({ organizationId: org.organizationId, actorId: user.id, action: 'assistant.query', entityType: 'assistant_conversation', entityId: conv.id,
      metadata: { intent: result.intent, records: result.records, composer, portal: ctx.portal, ...(routedBy ? { routedBy } : {}) } });
    emit('done', { messageId: msg!.id, references: refs, composer, note, intent: result.intent, proposedActions: proposed });
  }
}

@Controller('organizations/:orgId/assistant')
export class AssistantController {
  constructor(private readonly s: AssistantService) {}

  @Get() @RequireOrgRole('VIEWER')
  async welcome(@CurrentUser() u: AuthUser) { return { data: await this.s.welcome(u) }; }

  @Get('conversations') @RequireOrgRole('VIEWER')
  async list() { return { data: await this.s.conversations() }; }

  @Get('conversations/:id') @RequireOrgRole('VIEWER')
  async get(@Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.conversation(id) }; }

  @Delete('conversations/:id') @RequireOrgRole('VIEWER') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) { await this.s.remove(id); }

  @Delete('conversations') @RequireOrgRole('VIEWER') @HttpCode(204)
  async clear() { await this.s.clear(); }

  /** Confirms a change the assistant proposed; it runs with this request's own permissions. */
  @Post('actions/:id/confirm') @RequireOrgRole('VIEWER') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async confirm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.actions.confirm(currentOrg()!, u, id) }; }

  @Post('actions/:id/cancel') @RequireOrgRole('VIEWER') @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.actions.cancel(currentOrg()!, id) }; }

  /** Server-sent events: meta → stage* → delta* → done (or error). */
  @Post('ask') @RequireOrgRole('VIEWER') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async ask(@CurrentUser() u: AuthUser, @Body() dto: AskDto, @Res() res: Response) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const emit = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      await this.s.ask(u, dto, emit);
    } catch (e) {
      const status = (e as { getStatus?: () => number }).getStatus?.();
      emit('error', { message: status === 404 ? 'That conversation no longer exists. Start a new one.' : 'Something went wrong while answering. Try again in a moment.' });
    }
    res.end();
  }
}

@Module({ imports: [DependenciesModule, NotificationsModule, CommitmentsModule], controllers: [AssistantController], providers: [AssistantService, AssistantTools, Composer, AssistantActionsService] })
export class AssistantModule {}
