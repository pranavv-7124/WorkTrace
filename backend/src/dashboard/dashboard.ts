import { Controller, Get, Inject, Injectable, Module, Param } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { CurrentOrg, CurrentUser, RequireOrgRole, type AuthUser, type OrgContext } from '../common/security/decorators.js';
import { scopedSql } from '../common/scope.js';
import { DependenciesModule, DependenciesService } from '../graph/dependencies.js';
import { NotificationsModule, NotificationsService } from '../notifications/notifications.js';
import { AnalyticsModule, AnalyticsService } from '../analytics/analytics.js';

const OPEN = sql.raw(`('CONFIRMED','IN_PROGRESS','BLOCKED')`);
type Row = Record<string, any>;

/**
 * One endpoint, three dashboards. The caller's role in this organization picks which, and every number
 * is counted from records inside the caller's scope (the whole company for admins, their departments
 * and teams for managers, their own work for employees).
 */
@Injectable()
export class DashboardService {
  constructor(@Inject(DB) private readonly db: Database, private readonly deps: DependenciesService,
    private readonly notifications: NotificationsService, private readonly analytics: AnalyticsService) {}

  private async rows<T = Row>(q: SQL) { return (await this.db.execute(q)).rows as T[]; }

  private commitmentList(orgId: string, cond: SQL, order: SQL, limit = 8) {
    return this.rows(sql`
      select c.id, c.title, c.status, c.priority, to_char(c.deadline, 'YYYY-MM-DD') as deadline, p.id as "projectId", p.name as "projectName",
        u.display_name as "ownerName", c.owner_member_id as "ownerMemberId",
        case when c.deadline < current_date and c.status in ${OPEN} then current_date - c.deadline end as "daysOverdue",
        (select h.reason from commitment_status_history h where h.commitment_id = c.id and h.to_status = 'BLOCKED' order by h.created_at desc limit 1) as "blockedReason"
      from commitments c join projects p on p.id = c.project_id
      left join organization_members om on om.id = c.owner_member_id left join users u on u.id = om.user_id
      where c.organization_id = ${orgId} and c.deleted_at is null and ${cond}${scopedSql(sql`c.project_id`)}
      order by ${order} limit ${limit}`);
  }

  private async totals(orgId: string, extra: SQL = sql``) {
    const [t] = await this.rows(sql`
      select count(*) filter (where c.status in ${OPEN})::int as open,
        count(*) filter (where c.status = 'CONFIRMED')::int as "notStarted",
        count(*) filter (where c.status = 'IN_PROGRESS')::int as "inProgress",
        count(*) filter (where c.status = 'BLOCKED')::int as blocked,
        count(*) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(*) filter (where c.status in ${OPEN} and c.deadline between current_date and current_date + 7)::int as "dueWeek",
        count(*) filter (where c.status = 'COMPLETED')::int as completed,
        count(*) filter (where c.status = 'COMPLETED' and c.completed_at > now() - interval '30 days')::int as "completed30"
      from commitments c where c.organization_id = ${orgId} and c.deleted_at is null and c.status not in ('DRAFT','REJECTED')${extra}${scopedSql(sql`c.project_id`)}`);
    return t;
  }

  async get(org: OrgContext, user: AuthUser) {
    if (org.role === 'ORG_ADMIN') return { kind: 'admin' as const, ...(await this.admin(org.organizationId)) };
    if (org.role === 'MANAGER' || org.role === 'TEAM_LEAD') return { kind: 'manager' as const, ...(await this.manager(org)) };
    return { kind: 'employee' as const, ...(await this.employee(org, user)) };
  }

  private async admin(orgId: string) {
    const [people] = await this.rows(sql`
      select count(*) filter (where role = 'ORG_ADMIN' and status = 'ACTIVE')::int as admins,
        count(*) filter (where role = 'MANAGER' and status = 'ACTIVE')::int as managers,
        count(*) filter (where role = 'TEAM_LEAD' and status = 'ACTIVE')::int as "teamLeads",
        count(*) filter (where role = 'EMPLOYEE' and status = 'ACTIVE')::int as employees,
        count(*) filter (where role = 'VIEWER' and status = 'ACTIVE')::int as viewers,
        count(*) filter (where status = 'DEACTIVATED')::int as deactivated,
        (select count(*)::int from invitations i where i.organization_id = ${orgId} and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) as "pendingInvitations"
      from organization_members where organization_id = ${orgId}`);
    const departments = await this.rows(sql`
      select d.id, d.name,
        coalesce((select json_agg(u.display_name order by u.display_name) from department_managers dm join organization_members om on om.id = dm.member_id join users u on u.id = om.user_id where dm.department_id = d.id), '[]'::json) as managers,
        (select count(*)::int from teams t where t.department_id = d.id) as teams,
        (select count(distinct tm.member_id)::int from team_members tm join teams t on t.id = tm.team_id where t.department_id = d.id) as people,
        (select count(*)::int from commitments c join projects p on p.id = c.project_id where p.department_id = d.id and c.deleted_at is null and c.status in ${OPEN}) as open,
        (select count(*)::int from commitments c join projects p on p.id = c.project_id where p.department_id = d.id and c.deleted_at is null and c.status in ${OPEN} and c.deadline < current_date) as overdue
      from departments d where d.organization_id = ${orgId} order by d.name`);
    const [decisionTotals] = await this.rows(sql`
      select count(*)::int as total, count(*) filter (where implementation_status = 'NOT_STARTED')::int as "notStarted",
        count(*) filter (where implementation_status = 'IN_PROGRESS')::int as "inProgress", count(*) filter (where implementation_status = 'IMPLEMENTED')::int as implemented
      from decisions where organization_id = ${orgId} and deleted_at is null`);
    const recentDecisions = await this.rows(sql`
      select x.id, x.title, x.implementation_status as status, to_char(coalesce(x.decision_date, x.created_at::date), 'YYYY-MM-DD') as "decidedOn", p.name as "projectName"
      from decisions x join projects p on p.id = x.project_id where x.organization_id = ${orgId} and x.deleted_at is null
      order by coalesce(x.decision_date, x.created_at::date) desc, x.created_at desc limit 4`);
    const invitations = await this.rows(sql`
      select i.id, i.email, i.display_name as "displayName", i.role, i.expires_at as "expiresAt", (select name from teams where id = i.team_id) as "teamName"
      from invitations i where i.organization_id = ${orgId} and i.accepted_at is null and i.revoked_at is null and i.expires_at > now() order by i.created_at desc limit 5`);
    const activity = await this.rows(sql`
      select a.action, a.created_at as "createdAt", u.display_name as "actorName", a.metadata
      from audit_logs a left join users u on u.id = a.actor_id
      where a.organization_id = ${orgId} and (a.action like 'member.%' or a.action like 'invitation.%' or a.action like 'department.%' or a.action like 'team.%' or a.action = 'user.activated')
      order by a.created_at desc limit 6`);
    const [commitments, highRisk, upcoming, trend] = await Promise.all([
      this.totals(orgId),
      this.deps.risks(orgId, {}).then((r) => r.filter((x) => x.risk.level === 'HIGH').slice(0, 6).map((x) => ({ id: x.id, title: x.title, ownerName: x.ownerName, projectName: x.projectName, deadline: x.deadline, status: x.status, reason: x.risk.indicators[0]?.reason ?? '' }))),
      this.commitmentList(orgId, sql`c.status in ${OPEN} and c.deadline between current_date and current_date + 7`, sql`c.deadline, c.title`),
      this.analytics.overview(orgId, { days: 90 }).then((a) => a.weekly),
    ]);
    return { people, departments, commitments, highRisk, upcoming, decisions: { ...decisionTotals, recent: recentDecisions }, invitations, activity, trend };
  }

  private async manager(org: OrgContext) {
    const orgId = org.organizationId;
    const scope = org.scope!;
    const teams = await this.rows(sql`
      select t.id, t.name, d.name as "departmentName", (select count(*)::int from team_members tm where tm.team_id = t.id) as members
      from teams t left join departments d on d.id = t.department_id
      where t.organization_id = ${orgId}${scopedSql(sql`t.id`, 'teamIds')} order by t.name`);
    // People in the manager's teams and departments, with their workload. Counts, not scores.
    const team = await this.rows(sql`
      select om.id as "memberId", u.display_name as name, om.role, om.job_title as "jobTitle",
        count(c.id) filter (where c.status in ${OPEN})::int as open,
        count(c.id) filter (where c.status in ${OPEN} and c.deadline < current_date)::int as overdue,
        count(c.id) filter (where c.status = 'BLOCKED')::int as blocked,
        count(c.id) filter (where c.status = 'COMPLETED' and c.completed_at > now() - interval '30 days')::int as "completed30",
        greatest(max(c.last_progress_at), max(c.completed_at)) as "lastUpdateAt"
      from organization_members om join users u on u.id = om.user_id
      left join commitments c on c.owner_member_id = om.id and c.deleted_at is null and c.status not in ('DRAFT','REJECTED')${scopedSql(sql`c.project_id`)}
      where om.organization_id = ${orgId} and om.status = 'ACTIVE' and om.id <> ${org.memberId}${scopedSql(sql`om.id`, 'memberIds')}
      group by om.id, u.display_name, om.role, om.job_title order by overdue desc, open desc, u.display_name`);
    const updates = await this.rows(sql`
      select * from (
        select 'STATUS' as kind, h.created_at as at, u.display_name as "actorName", c.id as "commitmentId", c.title, h.to_status as detail, h.reason as note
        from commitment_status_history h join commitments c on c.id = h.commitment_id join users u on u.id = h.changed_by
        where c.organization_id = ${orgId} and c.deleted_at is null and h.changed_by <> (select user_id from organization_members where id = ${org.memberId})${scopedSql(sql`c.project_id`)}
        union all
        select 'COMMENT', cm.created_at, u.display_name, c.id, c.title, null, left(cm.body, 200)
        from commitment_comments cm join commitments c on c.id = cm.commitment_id join users u on u.id = cm.author_id
        where c.organization_id = ${orgId} and c.deleted_at is null and cm.author_id <> (select user_id from organization_members where id = ${org.memberId})${scopedSql(sql`c.project_id`)}
      ) x order by at desc limit 10`);
    const [commitments, overdue, upcoming, blocked, risks, trend, pendingReview] = await Promise.all([
      this.totals(orgId),
      this.commitmentList(orgId, sql`c.status in ${OPEN} and c.deadline < current_date`, sql`c.deadline, c.title`),
      this.commitmentList(orgId, sql`c.status in ${OPEN} and c.deadline between current_date and current_date + 7`, sql`c.deadline, c.title`),
      this.commitmentList(orgId, sql`c.status = 'BLOCKED'`, sql`c.deadline nulls last`),
      this.deps.risks(orgId, {}),
      this.analytics.overview(orgId, { days: 30 }).then((a) => a.weekly),
      this.rows(sql`select count(*)::int as n from extracted_items i join meetings m on m.id = i.meeting_id where i.organization_id = ${orgId} and i.review_status = 'PENDING' and m.deleted_at is null${scopedSql(sql`m.project_id`)}`),
    ]);
    // Work held up by something else: dependency-driven risk, not the item's own lateness.
    const atRiskFromDependencies = risks.filter((r) => r.risk.indicators.some((i) => i.code.startsWith('UPSTREAM') || i.code === 'DEADLINE_CONFLICT'))
      .slice(0, 6).map((r) => ({ id: r.id, title: r.title, ownerName: r.ownerName, deadline: r.deadline, level: r.risk.level, reason: r.risk.indicators.find((i) => i.code.startsWith('UPSTREAM') || i.code === 'DEADLINE_CONFLICT')!.reason }));
    return {
      scope: { all: scope.all, teams: teams.length, departments: scope.all ? null : scope.managedDepartmentIds.length },
      teams, team, commitments, overdue, upcoming, blocked, atRiskFromDependencies, updates, trend, pendingReview: pendingReview[0]?.n ?? 0,
    };
  }

  private async employee(org: OrgContext, user: AuthUser) {
    const orgId = org.organizationId;
    const mine = sql` and c.owner_member_id = ${org.memberId}`;
    const [commitments, upcoming, overdue, blocked, risks, recent, projects, teams] = await Promise.all([
      this.totals(orgId, mine),
      this.commitmentList(orgId, sql`c.owner_member_id = ${org.memberId} and c.status in ${OPEN} and c.deadline between current_date and current_date + 14`, sql`c.deadline, c.title`),
      this.commitmentList(orgId, sql`c.owner_member_id = ${org.memberId} and c.status in ${OPEN} and c.deadline < current_date`, sql`c.deadline, c.title`),
      this.commitmentList(orgId, sql`c.owner_member_id = ${org.memberId} and c.status = 'BLOCKED'`, sql`c.deadline nulls last`),
      this.deps.risks(orgId, {}),
      this.notifications.list(org, user, { filter: 'all' }).then((n) => n.slice(0, 6)),
      this.rows(sql`
        select p.id, p.name, p.status, to_char(p.target_date, 'YYYY-MM-DD') as "targetDate",
          count(c.id) filter (where c.owner_member_id = ${org.memberId} and c.status in ${OPEN})::int as "myOpen",
          count(c.id) filter (where c.status in ${OPEN})::int as "teamOpen"
        from projects p left join commitments c on c.project_id = p.id and c.deleted_at is null
        where p.organization_id = ${orgId} and p.deleted_at is null${scopedSql(sql`p.id`)}
        group by p.id order by "myOpen" desc, p.name limit 8`),
      this.rows(sql`select t.id, t.name from team_members tm join teams t on t.id = tm.team_id where tm.member_id = ${org.memberId} order by t.name`),
    ]);
    // Everything still open, blocked work included: it's still theirs to move.
    const inProgress = await this.commitmentList(orgId, sql`c.owner_member_id = ${org.memberId} and c.status in ${OPEN}`, sql`c.deadline nulls last, c.title`, 10);
    // "Blocked" for an employee also means: waiting on someone else's late or blocked work.
    const waiting = risks.filter((r) => r.ownerMemberId === org.memberId && r.risk.indicators.some((i) => i.code.startsWith('UPSTREAM')))
      .map((r) => ({ id: r.id, title: r.title, deadline: r.deadline, reason: r.risk.indicators.find((i) => i.code.startsWith('UPSTREAM'))!.reason }));
    return { commitments, inProgress, upcoming, overdue, blocked, waiting, recent, projects, teams };
  }
}

@Controller('organizations/:orgId/dashboard')
export class DashboardController {
  constructor(private readonly s: DashboardService) {}
  @Get() @RequireOrgRole('VIEWER')
  async get(@Param('orgId') _orgId: string, @CurrentOrg() org: OrgContext, @CurrentUser() u: AuthUser) { return { data: await this.s.get(org, u) }; }
}

@Module({ imports: [DependenciesModule, NotificationsModule, AnalyticsModule], controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
