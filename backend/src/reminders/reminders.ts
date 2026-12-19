import { Body, Controller, Get, Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown, Put } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { and, asc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { assistantConversations, jobRuns, memberEmailSettings, notifications } from '../database/schema/index.js';
import { CurrentOrg, RequireOrgRole, type AuthUser, type OrgContext } from '../common/security/decorators.js';
import type { OrgRole } from '../common/security/roles.js';
import { computeScope, requestContext } from '../common/scope.js';
import type { MemberPermission } from '../database/schema/index.js';
import { NotificationsModule, NotificationsService } from '../notifications/notifications.js';
import { layout, Mailer } from '../mail/mailer.js';
import { env } from '../config/env.js';
import { EventsService } from '../events/events.js';

const JOB = 'reminders';
const MODES = ['OFF', 'INSTANT', 'DAILY'] as const;
type EmailMode = (typeof MODES)[number];

export const reminderConfig = () => ({
  enabled: (process.env.REMINDERS ?? 'on') !== 'off',
  intervalMs: Math.max(1, Number(process.env.REMINDER_INTERVAL_MINUTES ?? 15)) * 60_000,
  digestHour: Math.min(23, Math.max(0, Number(process.env.DIGEST_HOUR ?? 8))),
  timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
  assistantRetentionDays: Number(process.env.ASSISTANT_RETENTION_DAYS ?? 90),
  notificationRetentionDays: Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 180),
});

/** The local calendar day (YYYY-MM-DD) and hour at `now` in the configured time zone. */
export function localClock(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

interface Recipient {
  memberId: string; organizationId: string; orgName: string; role: OrgRole; permissions: MemberPermission[];
  userId: string; email: string; name: string; mode: EmailMode; lastDigestOn: string | null;
}
type Pending = { id: string; type: string; title: string; body: string; commitmentId: string | null; meetingId: string | null };

const MAX_ITEMS = 20;

/**
 * Runs in the background inside the API: raises notifications for every active member (so reminders
 * appear even for people who haven't opened the app), emails them as each person chose, and deletes
 * chat history and old read notifications past their retention. A lease in `job_runs` makes sure only
 * one API process runs it at a time.
 */
@Injectable()
export class RemindersService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Reminders');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(@Inject(DB) private readonly db: Database, private readonly notes: NotificationsService, private readonly mailer: Mailer, private readonly events: EventsService) {}

  onApplicationBootstrap() {
    const cfg = reminderConfig();
    if (!cfg.enabled) { this.logger.log('Background reminders are turned off (REMINDERS=off)'); return; }
    // First run shortly after start-up, then on the interval.
    this.timer = setTimeout(() => this.loop(cfg.intervalMs), 20_000);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) clearTimeout(this.timer);
    await this.running?.catch(() => undefined);
  }

  private loop(intervalMs: number) {
    this.running = this.tick().catch((e) => this.logger.error(`Reminder run failed: ${(e as Error).message}`));
    void this.running.finally(() => { this.timer = setTimeout(() => this.loop(intervalMs), intervalMs); this.timer.unref(); });
  }

  /** One full run. Returns null when another process holds the lease. `now` is injectable for tests. */
  async tick(now = new Date()) {
    const cfg = reminderConfig();
    if (!(await this.acquire(cfg.intervalMs))) return null;
    const result = { members: 0, raised: 0, instantEmails: 0, digestEmails: 0, emailedNotifications: 0, conversationsDeleted: 0, notificationsDeleted: 0 };
    let error: string | null = null;
    try {
      const people = await this.recipients();
      result.members = people.length;
      const touched = new Map<string, string[]>();
      for (const p of people) {
        const n = await this.raise(p);
        result.raised += n;
        if (n) touched.set(p.organizationId, [...(touched.get(p.organizationId) ?? []), p.memberId]);
      }
      for (const [orgId, memberIds] of touched) await this.events.publish({ orgId, kind: 'notifications', memberIds });
      if (this.mailer.configured) {
        const clock = localClock(now, cfg.timeZone);
        for (const p of people) {
          if (p.mode === 'INSTANT') {
            const n = await this.sendInstant(p);
            if (n) { result.instantEmails++; result.emailedNotifications += n; }
          } else if (p.mode === 'DAILY' && clock.hour >= cfg.digestHour && (!p.lastDigestOn || p.lastDigestOn < clock.day)) {
            const n = await this.sendDigest(p, clock.day);
            if (n) { result.digestEmails++; result.emailedNotifications += n; }
          }
        }
      }
      result.conversationsDeleted = (await this.db.delete(assistantConversations)
        .where(lt(assistantConversations.updatedAt, new Date(now.getTime() - cfg.assistantRetentionDays * 86_400_000))).returning({ id: assistantConversations.id })).length;
      result.notificationsDeleted = (await this.db.delete(notifications)
        .where(and(sql`${notifications.readAt} is not null`, lt(notifications.occurredAt, new Date(now.getTime() - cfg.notificationRetentionDays * 86_400_000)))).returning({ id: notifications.id })).length;
    } catch (e) {
      error = (e as Error).message;
      throw e;
    } finally {
      await this.db.update(jobRuns).set({ leaseUntil: null, lastFinishedAt: new Date(), lastError: error, lastResult: result }).where(eq(jobRuns.name, JOB));
    }
    if (result.raised || result.instantEmails || result.digestEmails || result.conversationsDeleted)
      this.logger.log(`Raised ${result.raised} notifications, sent ${result.instantEmails + result.digestEmails} emails, removed ${result.conversationsDeleted} old conversations`);
    return result;
  }

  async status() {
    const [r] = await this.db.select().from(jobRuns).where(eq(jobRuns.name, JOB));
    const cfg = reminderConfig();
    return { enabled: cfg.enabled, emailConfigured: this.mailer.configured, intervalMinutes: cfg.intervalMs / 60_000, digestHour: cfg.digestHour, timeZone: cfg.timeZone,
      lastFinishedAt: r?.lastFinishedAt ?? null, lastError: r?.lastError ?? null, lastResult: r?.lastResult ?? null };
  }

  /** Takes the job lease if nobody holds a live one. */
  private async acquire(intervalMs: number) {
    await this.db.insert(jobRuns).values({ name: JOB }).onConflictDoNothing();
    // The lease uses the database clock, never the run's (possibly simulated) time.
    const until = sql`now() + make_interval(secs => ${Math.max(intervalMs, 10 * 60_000) / 1000})`;
    const rows = await this.db.update(jobRuns).set({ leaseUntil: until, lastStartedAt: sql`now()` })
      .where(and(eq(jobRuns.name, JOB), sql`(${jobRuns.leaseUntil} is null or ${jobRuns.leaseUntil} < now())`)).returning({ name: jobRuns.name });
    return rows.length === 1;
  }

  private async recipients(): Promise<Recipient[]> {
    const { rows } = await this.db.execute(sql`
      select m.id as "memberId", m.organization_id as "organizationId", o.name as "orgName", m.role, m.permissions,
             u.id as "userId", u.email, u.display_name as name,
             coalesce(es.mode::text, 'DAILY') as mode, es.last_digest_on::text as "lastDigestOn"
      from organization_members m
      join organizations o on o.id = m.organization_id
      join users u on u.id = m.user_id
      left join member_email_settings es on es.member_id = m.id
      where m.status = 'ACTIVE' and u.status = 'ACTIVE' and o.suspended_at is null
      order by m.organization_id, m.id`);
    return rows as unknown as Recipient[];
  }

  /** Raises this member's notifications with their own visibility scope, exactly as a request from them would. */
  private async raise(p: Recipient) {
    const before = await this.countFor(p.memberId);
    const scope = await computeScope(this.db, p.organizationId, p.memberId, p.role, p.permissions);
    const org = { organizationId: p.organizationId, role: p.role, memberId: p.memberId, permissions: p.permissions, scope };
    await requestContext.run({ org }, () => this.notes.sweep(org as unknown as OrgContext, { id: p.userId } as AuthUser, true));
    return (await this.countFor(p.memberId)) - before;
  }

  private async countFor(memberId: string) {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(eq(notifications.memberId, memberId));
    return r!.n;
  }

  private pending(memberId: string) {
    return this.db.select({ id: notifications.id, type: notifications.type, title: notifications.title, body: notifications.body, commitmentId: notifications.commitmentId, meetingId: notifications.meetingId })
      .from(notifications).where(and(eq(notifications.memberId, memberId), isNull(notifications.emailedAt), isNull(notifications.readAt)))
      .orderBy(asc(notifications.occurredAt)).limit(200);
  }

  private async markEmailed(ids: string[]) {
    if (ids.length) await this.db.update(notifications).set({ emailedAt: new Date() }).where(inArray(notifications.id, ids));
  }

  private lines(items: Pending[]) {
    const label: Record<string, string> = { ASSIGNED: 'Assigned to you', DUE_SOON: 'Due soon', OVERDUE: 'Overdue', UPSTREAM_BLOCKED: 'Blocked by other work', COMMENT: 'New comment', REVIEW_WAITING: 'Waiting for review' };
    const shown = items.slice(0, MAX_ITEMS).map((n) => `${label[n.type] ?? n.type}: “${n.title}”. ${n.body}`);
    if (items.length > MAX_ITEMS) shown.push(`…and ${items.length - MAX_ITEMS} more in WorkTrace.`);
    return shown;
  }

  private footer(p: Recipient) {
    return `You get this because you're a member of ${p.orgName}. Change or turn off these emails on the Notifications page.`;
  }

  private async sendInstant(p: Recipient) {
    const items = await this.pending(p.memberId);
    if (!items.length) return 0;
    const one = items.length === 1 ? items[0]! : null;
    const url = `${env.APP_BASE_URL}${one?.commitmentId ? `/commitments/${one.commitmentId}` : one?.meetingId ? `/meetings/${one.meetingId}` : '/notifications'}`;
    const heading = one ? one.title : `${items.length} updates in ${p.orgName}`;
    const ok = await this.mailer.send({ to: p.email, subject: one ? `${one.title}: ${one.body}`.slice(0, 140) : `${items.length} updates in ${p.orgName}`,
      ...layout(heading, [`Hi ${p.name},`, ...this.lines(items)], { label: one ? 'Open in WorkTrace' : 'See notifications', url }, this.footer(p)) });
    if (!ok) return 0;
    await this.markEmailed(items.map((i) => i.id));
    return items.length;
  }

  private async sendDigest(p: Recipient, day: string) {
    const items = await this.pending(p.memberId);
    // Record the day either way, so a quiet day doesn't retry every run.
    await this.db.insert(memberEmailSettings).values({ memberId: p.memberId, lastDigestOn: day })
      .onConflictDoUpdate({ target: memberEmailSettings.memberId, set: { lastDigestOn: day } });
    if (!items.length) return 0;
    const ok = await this.mailer.send({ to: p.email, subject: `Your WorkTrace summary for ${p.orgName}: ${items.length} ${items.length === 1 ? 'update' : 'updates'}`,
      ...layout(`Your daily summary for ${p.orgName}`, [`Hi ${p.name}, here's what needs your attention.`, ...this.lines(items)],
        { label: 'See notifications', url: `${env.APP_BASE_URL}/notifications` }, this.footer(p)) });
    if (!ok) {
      await this.db.update(memberEmailSettings).set({ lastDigestOn: null }).where(eq(memberEmailSettings.memberId, p.memberId));
      return 0;
    }
    await this.markEmailed(items.map((i) => i.id));
    return items.length;
  }
}

class EmailSettingsDto { @IsIn(MODES) mode!: EmailMode; }

@Controller('organizations/:orgId/notifications/email')
export class EmailSettingsController {
  constructor(@Inject(DB) private readonly db: Database, private readonly mailer: Mailer) {}

  private async read(memberId: string) {
    const [r] = await this.db.select({ mode: memberEmailSettings.mode }).from(memberEmailSettings).where(eq(memberEmailSettings.memberId, memberId));
    const cfg = reminderConfig();
    return { mode: (r?.mode ?? 'DAILY') as EmailMode, emailConfigured: this.mailer.configured, digestHour: cfg.digestHour, timeZone: cfg.timeZone };
  }

  @Get() @RequireOrgRole('VIEWER')
  async get(@CurrentOrg() org: OrgContext) { return { data: await this.read(org.memberId) }; }

  @Put() @RequireOrgRole('VIEWER')
  async set(@CurrentOrg() org: OrgContext, @Body() dto: EmailSettingsDto) {
    await this.db.insert(memberEmailSettings).values({ memberId: org.memberId, mode: dto.mode })
      .onConflictDoUpdate({ target: memberEmailSettings.memberId, set: { mode: dto.mode, updatedAt: new Date() } });
    return { data: await this.read(org.memberId) };
  }
}

@Module({ imports: [NotificationsModule], controllers: [EmailSettingsController], providers: [RemindersService], exports: [RemindersService] })
export class RemindersModule {}
