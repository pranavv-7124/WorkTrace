import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsIn, IsOptional } from 'class-validator';
import { and, count, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { notificationPreferences, notifications, notificationType } from '../database/schema/index.js';
import { CurrentOrg, CurrentUser, RequireOrgRole, type AuthUser, type OrgContext } from '../common/security/decorators.js';
import { hasRole } from '../common/security/roles.js';
import { scopedSql, visibleSql } from '../common/scope.js';
import { EventsService } from '../events/events.js';

export const TYPES = notificationType.enumValues;
type NotificationType = (typeof TYPES)[number];
const OPEN = sql.raw(`('CONFIRMED','IN_PROGRESS','BLOCKED')`);
const LOOKBACK = sql.raw(`interval '30 days'`);

/** One rule per notification type: a query that finds the events and inserts any not raised yet. */
function rules(orgId: string, memberId: string, userId: string): Record<NotificationType, SQL> {
  const ins = sql`insert into notifications (organization_id, member_id, type, commitment_id, meeting_id, title, body, dedupe_key, occurred_at)`;
  const tail = sql`on conflict (member_id, dedupe_key) do nothing`;
  const mine = sql`c.organization_id = ${orgId} and c.owner_member_id = ${memberId} and c.deleted_at is null`;
  return {
    ASSIGNED: sql`${ins}
      select c.organization_id, ${memberId}, 'ASSIGNED', c.id, null, c.title, coalesce(u.display_name, 'Someone') || ' made you the owner',
             'assigned:' || c.id, coalesce(oc.at, c.created_at)
      from commitments c
      left join lateral (select max(created_at) as at, (array_agg(changed_by order by created_at desc))[1] as by
                         from commitment_changes where commitment_id = c.id and field = 'owner' and new_value = ${memberId}::text) oc on true
      left join users u on u.id = coalesce(oc.by, c.confirmed_by, c.created_by)
      where ${mine} and c.status in ${OPEN} and coalesce(oc.by, c.confirmed_by, c.created_by) <> ${userId}
        and coalesce(oc.at, c.created_at) > now() - ${LOOKBACK}
      ${tail}`,
    DUE_SOON: sql`${ins}
      select c.organization_id, ${memberId}, 'DUE_SOON', c.id, null, c.title,
             case when c.deadline = current_date then 'Due today' when c.deadline = current_date + 1 then 'Due tomorrow'
                  else 'Due ' || trim(to_char(c.deadline, 'Day')) end,
             'due:' || c.id || ':' || c.deadline, now()
      from commitments c where ${mine} and c.status in ${OPEN} and c.deadline between current_date and current_date + 2
      ${tail}`,
    OVERDUE: sql`${ins}
      select c.organization_id, ${memberId}, 'OVERDUE', c.id, null, c.title,
             'Was due ' || to_char(c.deadline, 'FMMon FMDD') || '. Update the status or agree a new date.',
             'overdue:' || c.id || ':' || c.deadline, (c.deadline + 1)::timestamptz
      from commitments c where ${mine} and c.status in ${OPEN} and c.deadline < current_date and c.deadline > current_date - ${LOOKBACK}
      ${tail}`,
    UPSTREAM_BLOCKED: sql`${ins}
      select c.organization_id, ${memberId}, 'UPSTREAM_BLOCKED', c.id, null, c.title,
             case when ${visibleSql(sql`up.project_id`)} then '“' || up.title || '”, which this waits on, is blocked' || coalesce(': ' || h.reason, '.')
                  else 'Work in another team that this waits on is blocked.' end,
             'blocked:' || c.id || ':' || h.id, h.created_at
      from commitments c
      join commitment_dependencies d on d.from_commitment_id = c.id
      join commitments up on up.id = d.to_commitment_id and up.status = 'BLOCKED' and up.deleted_at is null
      join lateral (select id, reason, created_at from commitment_status_history
                    where commitment_id = up.id and to_status = 'BLOCKED' order by created_at desc limit 1) h on true
      where ${mine} and c.status in ${OPEN}
      ${tail}`,
    COMMENT: sql`${ins}
      select c.organization_id, ${memberId}, 'COMMENT', c.id, null, c.title, u.display_name || ': ' || left(cm.body, 160),
             'comment:' || cm.id, cm.created_at
      from commitments c join commitment_comments cm on cm.commitment_id = c.id join users u on u.id = cm.author_id
      where ${mine} and cm.author_id <> ${userId} and cm.created_at > now() - ${LOOKBACK}
      ${tail}`,
    REVIEW_WAITING: sql`${ins}
      select m.organization_id, ${memberId}, 'REVIEW_WAITING', null, m.id, m.title,
             p.n || case when p.n = 1 then ' item is' else ' items are' end || ' waiting for review',
             'review:' || p.job_id, p.at
      from meetings m
      join lateral (select count(*)::int as n, max(i.job_id::text) as job_id, max(j.finished_at) as at
                    from extracted_items i join ai_processing_jobs j on j.id = i.job_id
                    where i.meeting_id = m.id and i.review_status = 'PENDING') p on p.n > 0
      where m.organization_id = ${orgId} and m.deleted_at is null and p.at > now() - ${LOOKBACK}${scopedSql(sql`m.project_id`)}
      ${tail}`,
  };
}

class ListQuery { @IsOptional() @IsIn(['all', 'unread']) filter?: 'all' | 'unread'; }
class PrefsDto { @IsArray() @IsIn(TYPES, { each: true }) muted!: NotificationType[]; }

@Injectable()
export class NotificationsService {
  private readonly lastSweep = new Map<string, number>(); // `${orgId}:${memberId}` → time of last sweep
  constructor(@Inject(DB) private readonly db: Database, events: EventsService) {
    // Anything changing in an organization may raise new notifications there: let the next read sweep again.
    events.subscribe((e) => { for (const k of this.lastSweep.keys()) if (k.startsWith(`${e.orgId}:`)) this.lastSweep.delete(k); });
  }

  /** Raises anything new for this member. Cheap, indexed queries; at most once every 30 seconds per member. */
  async sweep(org: OrgContext, user: AuthUser, force = false) {
    const key = `${org.organizationId}:${org.memberId}`;
    const last = this.lastSweep.get(key) ?? 0;
    if (!force && Date.now() - last < Number(process.env.NOTIFY_SWEEP_MS ?? 30_000)) return;
    this.lastSweep.set(key, Date.now());
    const muted = new Set(await this.muted(org.memberId));
    const r = rules(org.organizationId, org.memberId, user.id);
    for (const t of TYPES) {
      if (muted.has(t)) continue;
      if (t === 'REVIEW_WAITING' && !hasRole(org.role, 'TEAM_LEAD')) continue;
      await this.db.execute(r[t]);
    }
  }

  async list(org: OrgContext, user: AuthUser, q: ListQuery) {
    await this.sweep(org, user);
    const conds = [eq(notifications.memberId, org.memberId)];
    if (q.filter === 'unread') conds.push(isNull(notifications.readAt));
    return this.db.select({
      id: notifications.id, type: notifications.type, title: notifications.title, body: notifications.body,
      commitmentId: notifications.commitmentId, meetingId: notifications.meetingId, occurredAt: notifications.occurredAt, readAt: notifications.readAt,
    }).from(notifications).where(and(...conds)).orderBy(desc(notifications.occurredAt)).limit(100);
  }

  async unreadCount(org: OrgContext, user: AuthUser) {
    await this.sweep(org, user);
    const [r] = await this.db.select({ n: count() }).from(notifications).where(and(eq(notifications.memberId, org.memberId), isNull(notifications.readAt)));
    return r.n;
  }

  async markRead(org: OrgContext, id: string) {
    await this.db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.memberId, org.memberId), isNull(notifications.readAt)));
  }

  async markAllRead(org: OrgContext) {
    await this.db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.memberId, org.memberId), isNull(notifications.readAt)));
  }

  async muted(memberId: string) {
    return (await this.db.select({ type: notificationPreferences.type }).from(notificationPreferences).where(eq(notificationPreferences.memberId, memberId))).map((r) => r.type);
  }

  async setMuted(org: OrgContext, muted: NotificationType[]) {
    await this.db.transaction(async (tx) => {
      await tx.delete(notificationPreferences).where(eq(notificationPreferences.memberId, org.memberId));
      if (muted.length) await tx.insert(notificationPreferences).values([...new Set(muted)].map((type) => ({ memberId: org.memberId, type })));
    });
    this.lastSweep.delete(`${org.organizationId}:${org.memberId}`);
    return this.muted(org.memberId);
  }
}

@Controller('organizations/:orgId/notifications')
export class NotificationsController {
  constructor(private readonly s: NotificationsService) {}

  @Get() @RequireOrgRole('VIEWER')
  async list(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser, @Query() q: ListQuery) { return { data: await this.s.list(org, u, q) }; }

  @Get('unread-count') @RequireOrgRole('VIEWER')
  async unread(@CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser) { return { data: { count: await this.s.unreadCount(org, u) } }; }

  @Post('read-all') @HttpCode(204) @RequireOrgRole('VIEWER')
  async readAll(@CurrentOrg() org: OrgContext) { await this.s.markAllRead(org); }

  @Post(':id/read') @HttpCode(204) @RequireOrgRole('VIEWER')
  async read(@CurrentOrg() org: OrgContext, @Param('id', ParseUUIDPipe) id: string) { await this.s.markRead(org, id); }

  @Get('preferences') @RequireOrgRole('VIEWER')
  async prefs(@CurrentOrg() org: OrgContext) { return { data: { types: TYPES, muted: await this.s.muted(org.memberId) } }; }

  @Put('preferences') @RequireOrgRole('VIEWER')
  async setPrefs(@CurrentOrg() org: OrgContext, @Body() dto: PrefsDto) { return { data: { types: TYPES, muted: await this.s.setMuted(org, dto.muted) } }; }
}

@Module({ controllers: [NotificationsController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
