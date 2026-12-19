import { Controller, Get, Inject, Injectable, Module, Param, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID } from 'class-validator';
import { sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { RequireOrgRole } from '../common/security/decorators.js';
import { assertVisible, scopedSql } from '../common/scope.js';

class AnalyticsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([30, 90, 180]) days?: number;
  @IsOptional() @IsUUID() projectId?: string;
}

/**
 * Every figure is computed from recorded commitments, status history and review actions.
 * Nothing is estimated: where there isn't enough history, the number is returned with its sample size
 * and the client says so instead of showing a misleading rate.
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async rows<T>(q: ReturnType<typeof sql>) { return (await this.db.execute(q)).rows as T[]; }

  async overview(orgId: string, q: AnalyticsQuery) {
    const days = q.days ?? 90;
    const proj = q.projectId ? sql`and c.project_id = ${q.projectId}` : sql``;
    const projI = q.projectId ? sql`and m.project_id = ${q.projectId}` : sql``;
    if (q.projectId) assertVisible(q.projectId, 'Project');
    const live = sql`c.organization_id = ${orgId} and c.deleted_at is null and c.status not in ('DRAFT','REJECTED') ${proj}${scopedSql(sql`c.project_id`)}`;
    const since = sql`(current_date - ${days}::int)`;

    const [totals] = await this.rows<Record<string, number>>(sql`
      select
        count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED'))::int as open,
        count(*) filter (where c.status = 'BLOCKED')::int as blocked,
        count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED') and c.deadline < current_date)::int as overdue,
        count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED') and c.deadline is null)::int as no_deadline,
        count(*) filter (where coalesce(c.confirmed_at, c.created_at) >= ${since})::int as created,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since})::int as completed,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since} and c.deadline is not null)::int as completed_with_deadline,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since} and c.deadline is not null and c.completed_at::date <= c.deadline)::int as completed_on_time,
        count(*) filter (where c.deadline_changes > 0 and coalesce(c.confirmed_at, c.created_at) >= ${since})::int as rescheduled,
        coalesce(round((avg(extract(epoch from c.completed_at - coalesce(c.confirmed_at, c.created_at)) / 86400)
          filter (where c.status = 'COMPLETED' and c.completed_at >= ${since}))::numeric, 1), 0)::float as avg_days_to_complete
      from commitments c where ${live}`);

    const weekly = await this.rows<{ week: string; created: number; completed: number }>(sql`
      with weeks as (select generate_series(date_trunc('week', ${since}::timestamp), date_trunc('week', now()), interval '1 week')::date as week)
      select to_char(w.week, 'YYYY-MM-DD') as week,
        (select count(*) from commitments c where ${live} and date_trunc('week', coalesce(c.confirmed_at, c.created_at))::date = w.week)::int as created,
        (select count(*) from commitments c where ${live} and c.status = 'COMPLETED' and date_trunc('week', c.completed_at)::date = w.week)::int as completed
      from weeks w order by w.week`);

    const status = await this.rows<{ status: string; n: number }>(sql`
      select c.status, count(*)::int as n from commitments c where ${live} and c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED') group by c.status`);

    const owners = await this.rows<{ memberId: string | null; name: string; open: number; overdue: number; blocked: number; completed: number; onTime: number; withDeadline: number }>(sql`
      select c.owner_member_id as "memberId", coalesce(u.display_name, 'No owner') as name,
        count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED'))::int as open,
        count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED') and c.deadline < current_date)::int as overdue,
        count(*) filter (where c.status = 'BLOCKED')::int as blocked,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since})::int as completed,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since} and c.deadline is not null and c.completed_at::date <= c.deadline)::int as "onTime",
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since} and c.deadline is not null)::int as "withDeadline"
      from commitments c left join organization_members m on m.id = c.owner_member_id left join users u on u.id = m.user_id
      where ${live} group by 1, 2
      having count(*) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED')) > 0 or count(*) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since}) > 0
      order by open desc, name`);

    const projects = await this.rows<{ projectId: string; name: string; open: number; overdue: number; blocked: number; completed: number }>(sql`
      select p.id as "projectId", p.name,
        count(c.id) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED'))::int as open,
        count(c.id) filter (where c.status in ('CONFIRMED','IN_PROGRESS','BLOCKED') and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked,
        count(c.id) filter (where c.status = 'COMPLETED' and c.completed_at >= ${since})::int as completed
      from projects p left join commitments c on c.project_id = p.id and c.deleted_at is null and c.status not in ('DRAFT','REJECTED')
      where p.organization_id = ${orgId} ${q.projectId ? sql`and p.id = ${q.projectId}` : sql``}${scopedSql(sql`p.id`)}
      group by p.id, p.name having count(c.id) > 0 order by overdue desc, open desc, p.name`);

    const review = await this.rows<{ status: string; n: number }>(sql`
      select i.review_status as status, count(*)::int as n
      from extracted_items i join meetings m on m.id = i.meeting_id
      where i.organization_id = ${orgId} and i.created_at >= ${since} ${projI}${scopedSql(sql`m.project_id`)}
      group by i.review_status`);

    return { days, totals, weekly, status, owners, projects, review };
  }
}

@Controller('organizations/:orgId/analytics')
export class AnalyticsController {
  constructor(private readonly s: AnalyticsService) {}
  @Get() @RequireOrgRole('TEAM_LEAD')
  async get(@Param('orgId') orgId: string, @Query() q: AnalyticsQuery) { return { data: await this.s.overview(orgId, q) }; }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService], exports: [AnalyticsService] })
export class AnalyticsModule {}
