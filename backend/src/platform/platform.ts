import {
  Body, type CanActivate, Controller, type ExecutionContext, ForbiddenException, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { organizations } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, type AuthUser } from '../common/security/decorators.js';
import { RemindersModule, RemindersService } from '../reminders/reminders.js';
import { EventsService } from '../events/events.js';

/** Only the people who run this installation. Everyone else gets 404, so the console's existence isn't revealed. */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user?.isSuperAdmin) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return true;
  }
}

class ListQuery { @IsOptional() @IsString() @MaxLength(100) q?: string; }
class SuspendDto { @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @Length(3, 300, { message: 'Give a reason of 3 to 300 characters.' }) reason!: string; }

const n = (v: unknown) => Number(v ?? 0);

/**
 * The platform owner's view: health of the installation and its organizations, as counts and names only.
 * It never shows the content of anyone's meetings, commitments or conversations.
 */
@Injectable()
export class PlatformService {
  constructor(@Inject(DB) private readonly db: Database, private readonly reminders: RemindersService, private readonly audit: AuditService, private readonly events: EventsService) {}

  private async one<T>(q: ReturnType<typeof sql>) { return ((await this.db.execute(q)).rows[0] ?? {}) as T; }

  async overview() {
    const orgs = await this.one<Record<string, unknown>>(sql`select count(*) total, count(*) filter (where is_demo) demo, count(*) filter (where suspended_at is not null) suspended,
      count(*) filter (where created_at > now() - interval '30 days') new30 from organizations`);
    const people = await this.one<Record<string, unknown>>(sql`select count(*) total, count(*) filter (where last_login_at > now() - interval '7 days') active7,
      count(*) filter (where last_login_at > now() - interval '30 days') active30 from users where status = 'ACTIVE'`);
    const work = await this.one<Record<string, unknown>>(sql`select
      (select count(*) from meetings where deleted_at is null) meetings,
      (select count(*) from meetings where deleted_at is null and status = 'PROCESSED') processed,
      (select count(*) from commitments where deleted_at is null and status in ('CONFIRMED','IN_PROGRESS','BLOCKED','COMPLETED')) commitments,
      (select count(*) from commitments where deleted_at is null and status in ('CONFIRMED','IN_PROGRESS','BLOCKED')) open,
      (select count(*) from commitments where deleted_at is null and status in ('CONFIRMED','IN_PROGRESS','BLOCKED') and deadline < current_date) overdue`);
    const jobs = await this.one<Record<string, unknown>>(sql`select count(*) filter (where status = 'QUEUED') queued, count(*) filter (where status = 'RUNNING') running,
      count(*) filter (where status = 'FAILED' and finished_at > now() - interval '24 hours') failed24,
      count(*) filter (where status = 'SUCCEEDED' and finished_at > now() - interval '24 hours') succeeded24 from ai_processing_jobs`);
    const assistant = await this.one<Record<string, unknown>>(sql`select count(*) filter (where action = 'assistant.query') questions,
      count(*) filter (where action = 'assistant.action_confirmed') actions from audit_logs where created_at > now() - interval '7 days'`);
    const ai = await fetch(`${(process.env.AI_SERVICE_URL ?? `http://127.0.0.1:${process.env.AI_SERVICE_PORT ?? 8000}`).replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(3000) })
      .then(async (r) => (r.status < 500 || r.status === 503 ? (await r.json()) as { status?: string; components?: { llm?: { status?: string; provider?: string; model?: string; detail?: string } } } : null)).catch(() => null);
    return {
      organizations: { total: n(orgs.total), demo: n(orgs.demo), suspended: n(orgs.suspended), newLast30Days: n(orgs.new30) },
      users: { total: n(people.total), activeLast7Days: n(people.active7), activeLast30Days: n(people.active30) },
      work: { meetings: n(work.meetings), processedMeetings: n(work.processed), commitments: n(work.commitments), openCommitments: n(work.open), overdueCommitments: n(work.overdue) },
      extraction: { queued: n(jobs.queued), running: n(jobs.running), failedLast24h: n(jobs.failed24), succeededLast24h: n(jobs.succeeded24) },
      assistant: { questionsLast7Days: n(assistant.questions), confirmedActionsLast7Days: n(assistant.actions) },
      services: { aiService: ai ? { reachable: true, status: ai.status ?? 'UP', model: ai.components?.llm ?? null } : { reachable: false, status: 'DOWN', model: null }, reminders: await this.reminders.status() },
    };
  }

  async organizations(q?: string) {
    const filter = q?.trim() ? sql` and (o.name ilike ${`%${q.trim()}%`} or o.slug ilike ${`%${q.trim()}%`})` : sql``;
    const rows = (await this.db.execute(sql`
      select o.id, o.name, o.slug, o.is_demo as "isDemo", o.created_at as "createdAt", o.suspended_at as "suspendedAt", o.suspended_reason as "suspendedReason",
        (select count(*)::int from organization_members m where m.organization_id = o.id and m.status = 'ACTIVE') as members,
        (select count(*)::int from meetings x where x.organization_id = o.id and x.deleted_at is null) as meetings,
        (select count(*)::int from commitments c where c.organization_id = o.id and c.deleted_at is null and c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED')) as "openCommitments",
        (select max(a.created_at) from audit_logs a where a.organization_id = o.id) as "lastActivityAt",
        coalesce((select json_agg(json_build_object('name', u.display_name, 'email', u.email) order by u.display_name)
          from organization_members m join users u on u.id = m.user_id where m.organization_id = o.id and m.role = 'ORG_ADMIN' and m.status = 'ACTIVE'), '[]') as admins
      from organizations o where true${filter}
      order by o.suspended_at is not null desc, "lastActivityAt" desc nulls last, o.created_at desc limit 200`)).rows;
    return rows;
  }

  private async find(id: string) {
    const [o] = await this.db.select({ id: organizations.id, name: organizations.name, suspendedAt: organizations.suspendedAt }).from(organizations).where(eq(organizations.id, id));
    if (!o) throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    return o;
  }

  async suspend(actor: AuthUser, id: string, reason: string) {
    const o = await this.find(id);
    if (o.suspendedAt) throw new ForbiddenException({ code: 'ALREADY_SUSPENDED', message: `${o.name} is already suspended.` });
    await this.db.update(organizations).set({ suspendedAt: new Date(), suspendedReason: reason }).where(eq(organizations.id, id));
    await this.audit.record({ organizationId: id, actorId: actor.id, action: 'platform.organization_suspended', entityType: 'organization', entityId: id, metadata: { reason } });
    await this.events.publish({ orgId: id, kind: 'organization' });
    return (await this.organizations()).find((r) => (r as { id: string }).id === id);
  }

  async restore(actor: AuthUser, id: string) {
    const o = await this.find(id);
    if (!o.suspendedAt) throw new ForbiddenException({ code: 'NOT_SUSPENDED', message: `${o.name} isn't suspended.` });
    await this.db.update(organizations).set({ suspendedAt: null, suspendedReason: null }).where(eq(organizations.id, id));
    await this.audit.record({ organizationId: id, actorId: actor.id, action: 'platform.organization_restored', entityType: 'organization', entityId: id });
    return (await this.organizations()).find((r) => (r as { id: string }).id === id);
  }
}

@Controller('platform')
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(private readonly s: PlatformService) {}

  @Get('overview') async overview() { return { data: await this.s.overview() }; }
  @Get('organizations') async list(@Query() q: ListQuery) { return { data: await this.s.organizations(q.q) }; }
  @Post('organizations/:id/suspend') @HttpCode(200)
  async suspend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuspendDto) { return { data: await this.s.suspend(u, id, dto.reason) }; }
  @Post('organizations/:id/restore') @HttpCode(200)
  async restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.restore(u, id) }; }
}

@Module({ imports: [RemindersModule], controllers: [PlatformController], providers: [PlatformService, PlatformAdminGuard] })
export class PlatformModule {}
