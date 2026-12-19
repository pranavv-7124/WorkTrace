import { BadRequestException, Controller, Get, Inject, Injectable, Module, NotFoundException, Param, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { RequireOrgRole } from '../common/security/decorators.js';
import { assertVisible, scopedSql } from '../common/scope.js';

const KINDS = ['weekly', 'project', 'overdue'] as const;
type Kind = (typeof KINDS)[number];

class ReportQuery {
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsUUID() projectId?: string;
}

export interface Evidence { meetingId: string | null; meetingTitle: string | null; meetingDate: string | null; quote: string | null; speaker: string | null; line: number | null; document: string | null }
export interface ReportCommitment {
  type: 'commitment'; id: string; title: string; status: string; priority: string; owner: string | null; project: string
  deadline: string | null; completedAt: string | null; daysOverdue: number | null; waitingOnThis: number; blockedReason: string | null
  verification: 'CONFIRMED_FROM_AI' | 'MANUAL'; evidence: Evidence | null
}
export interface ReportDecision { type: 'decision'; id: string; title: string; status: string; owner: string | null; project: string; decidedOn: string | null; evidence: Evidence | null }
export interface ReportMeeting { type: 'meeting'; id: string; title: string; project: string; date: string; confirmed: number; pending: number }
export interface ReportSection { key: string; title: string; note?: string; empty: string; items: (ReportCommitment | ReportDecision | ReportMeeting)[] }

const OPEN = sql.raw(`('CONFIRMED','IN_PROGRESS','BLOCKED')`);

/**
 * Reports are assembled from records, not written by a model: every line is a confirmed commitment,
 * decision or meeting, and carries the quote it was confirmed from when there is one.
 */
@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async rows<T>(q: SQL) { return (await this.db.execute(q)).rows as T[]; }

  private commitments(orgId: string, cond: SQL, order: SQL = sql`c.deadline nulls last, c.title`) {
    return this.rows<Record<string, any>>(sql`
      select c.id, c.title, c.status, c.priority, u.display_name as owner, p.name as project, to_char(c.deadline, 'YYYY-MM-DD') as deadline,
        c.completed_at, c.verification_state,
        case when c.status in ${OPEN} and c.deadline < current_date then current_date - c.deadline end as days_overdue,
        (select count(*)::int from commitment_dependencies dd where dd.to_commitment_id = c.id) as waiting_on_this,
        (select h.reason from commitment_status_history h where h.commitment_id = c.id and h.to_status = 'BLOCKED' order by h.created_at desc limit 1) as blocked_reason,
        m.id as meeting_id, m.title as meeting_title, m.meeting_date, i.evidence_text, i.speaker, i.line_number, d.original_filename
      from commitments c
      join projects p on p.id = c.project_id
      left join organization_members om on om.id = c.owner_member_id left join users u on u.id = om.user_id
      left join extracted_items i on i.id = c.source_item_id
      left join documents d on d.id = i.document_id
      left join meetings m on m.id = c.meeting_id
      where c.organization_id = ${orgId} and c.deleted_at is null and c.status not in ('DRAFT','REJECTED') and ${cond}${scopedSql(sql`c.project_id`)}
      order by ${order}`).then((rs) => rs.map((r): ReportCommitment => ({
      type: 'commitment', id: r.id, title: r.title, status: r.status, priority: r.priority, owner: r.owner, project: r.project,
      deadline: r.deadline, completedAt: r.completed_at, daysOverdue: r.days_overdue, waitingOnThis: r.waiting_on_this, blockedReason: r.blocked_reason,
      verification: r.verification_state,
      evidence: r.evidence_text || r.meeting_id ? { meetingId: r.meeting_id, meetingTitle: r.meeting_title, meetingDate: r.meeting_date, quote: r.evidence_text, speaker: r.speaker, line: r.line_number, document: r.original_filename } : null,
    })));
  }

  private decisions(orgId: string, cond: SQL) {
    return this.rows<Record<string, any>>(sql`
      select x.id, x.title, x.implementation_status, u.display_name as owner, p.name as project, to_char(coalesce(x.decision_date, m.meeting_date::date, x.created_at::date), 'YYYY-MM-DD') as decided_on,
        m.id as meeting_id, m.title as meeting_title, m.meeting_date, x.evidence_text, x.line_number, d.original_filename
      from decisions x join projects p on p.id = x.project_id
      left join organization_members om on om.id = x.owner_member_id left join users u on u.id = om.user_id
      left join meetings m on m.id = x.meeting_id left join documents d on d.id = x.document_id
      where x.organization_id = ${orgId} and x.deleted_at is null and ${cond}${scopedSql(sql`x.project_id`)}
      order by decided_on desc, x.title`).then((rs) => rs.map((r): ReportDecision => ({
      type: 'decision', id: r.id, title: r.title, status: r.implementation_status, owner: r.owner, project: r.project, decidedOn: r.decided_on,
      evidence: r.evidence_text || r.meeting_id ? { meetingId: r.meeting_id, meetingTitle: r.meeting_title, meetingDate: r.meeting_date, quote: r.evidence_text, speaker: null, line: r.line_number, document: r.original_filename } : null,
    })));
  }

  private meetings(orgId: string, cond: SQL) {
    return this.rows<Record<string, any>>(sql`
      select m.id, m.title, p.name as project, m.meeting_date,
        (select count(*)::int from extracted_items i where i.meeting_id = m.id and i.review_status = 'CONFIRMED') as confirmed,
        (select count(*)::int from extracted_items i where i.meeting_id = m.id and i.review_status = 'PENDING') as pending
      from meetings m join projects p on p.id = m.project_id
      where m.organization_id = ${orgId} and m.deleted_at is null and ${cond}${scopedSql(sql`m.project_id`)} order by m.meeting_date desc`).then((rs) => rs.map((r): ReportMeeting => ({
      type: 'meeting', id: r.id, title: r.title, project: r.project, date: r.meeting_date, confirmed: r.confirmed, pending: r.pending,
    })));
  }

  async build(orgId: string, kind: Kind, q: ReportQuery) {
    if (q.projectId) assertVisible(q.projectId, 'Project');
    const [org] = await this.rows<{ name: string }>(sql`select name from organizations where id = ${orgId}`);
    const generatedAt = new Date().toISOString();
    const today = new Date().toISOString().slice(0, 10);

    if (kind === 'weekly') {
      const to = q.to ?? today;
      const from = q.from ?? new Date(Date.parse(to) - 6 * 86_400_000).toISOString().slice(0, 10);
      if (from > to) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start date must be on or before the end date.' });
      const proj = q.projectId ? sql`and c.project_id = ${q.projectId}` : sql``;
      const projD = q.projectId ? sql`and x.project_id = ${q.projectId}` : sql``;
      const projM = q.projectId ? sql`and m.project_id = ${q.projectId}` : sql``;
      const inRange = (col: SQL) => sql`${col}::date between ${from}::date and ${to}::date`;
      const sections: ReportSection[] = [
        { key: 'completed', title: 'Completed', empty: 'Nothing was completed in this period.', items: await this.commitments(orgId, sql`c.status = 'COMPLETED' and ${inRange(sql`c.completed_at`)} ${proj}`, sql`c.completed_at`) },
        { key: 'new', title: 'Newly confirmed', note: 'Commitments confirmed from meetings or added by hand in this period.', empty: 'No new commitments.', items: await this.commitments(orgId, sql`${inRange(sql`coalesce(c.confirmed_at, c.created_at)`)} ${proj}`) },
        { key: 'decisions', title: 'Decisions', empty: 'No decisions were recorded.', items: await this.decisions(orgId, sql`${inRange(sql`coalesce(x.decision_date::timestamptz, x.created_at)`)} ${projD}`) },
        { key: 'blocked', title: 'Blocked now', empty: 'Nothing is blocked.', items: await this.commitments(orgId, sql`c.status = 'BLOCKED' ${proj}`) },
        { key: 'overdue', title: 'Overdue now', empty: 'Nothing is overdue.', items: await this.commitments(orgId, sql`c.status in ${OPEN} and c.deadline < current_date ${proj}`) },
        { key: 'upcoming', title: 'Due in the next 7 days', empty: 'Nothing is due in the next week.', items: await this.commitments(orgId, sql`c.status in ${OPEN} and c.deadline between current_date and current_date + 7 ${proj}`) },
        { key: 'meetings', title: 'Meetings in this period', empty: 'No meetings were recorded.', items: await this.meetings(orgId, sql`${inRange(sql`m.meeting_date`)} ${projM}`) },
      ];
      return { kind, title: 'Weekly summary', organization: org.name, period: { from, to }, generatedAt, sections };
    }

    if (kind === 'project') {
      if (!q.projectId) throw new BadRequestException({ code: 'PROJECT_REQUIRED', message: 'Choose a project for this report.' });
      const [p] = await this.rows<{ name: string; description: string | null; status: string; target: string | null; owner: string | null }>(sql`
        select p.name, p.description, p.status, to_char(p.target_date, 'YYYY-MM-DD') as target, u.display_name as owner
        from projects p left join organization_members om on om.id = p.owner_member_id left join users u on u.id = om.user_id
        where p.id = ${q.projectId} and p.organization_id = ${orgId}`);
      if (!p) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      const proj = sql`c.project_id = ${q.projectId}`;
      const sections: ReportSection[] = [
        { key: 'attention', title: 'Needs attention', note: 'Blocked or past the deadline.', empty: 'Nothing is blocked or overdue.', items: await this.commitments(orgId, sql`${proj} and (c.status = 'BLOCKED' or (c.status in ${OPEN} and c.deadline < current_date))`) },
        { key: 'in_progress', title: 'In progress', empty: 'Nothing is in progress.', items: await this.commitments(orgId, sql`${proj} and c.status = 'IN_PROGRESS' and (c.deadline is null or c.deadline >= current_date)`) },
        { key: 'not_started', title: 'Not started', empty: 'Nothing is waiting to start.', items: await this.commitments(orgId, sql`${proj} and c.status = 'CONFIRMED' and (c.deadline is null or c.deadline >= current_date)`) },
        { key: 'completed', title: 'Completed in the last 30 days', empty: 'Nothing was completed recently.', items: await this.commitments(orgId, sql`${proj} and c.status = 'COMPLETED' and c.completed_at > now() - interval '30 days'`, sql`c.completed_at desc`) },
        { key: 'decisions', title: 'Decisions', empty: 'No decisions recorded for this project.', items: await this.decisions(orgId, sql`x.project_id = ${q.projectId}`) },
        { key: 'meetings', title: 'Meetings', empty: 'No meetings yet.', items: await this.meetings(orgId, sql`m.project_id = ${q.projectId}`) },
      ];
      return { kind, title: `Project report: ${p.name}`, organization: org.name, project: p, generatedAt, sections };
    }

    const items = await this.commitments(orgId, sql`c.status in ${OPEN} and c.deadline < current_date ${q.projectId ? sql`and c.project_id = ${q.projectId}` : sql``}`,
      sql`u.display_name nulls last, c.deadline`);
    const byOwner = new Map<string, ReportCommitment[]>();
    for (const i of items) { const k = i.owner ?? 'No owner'; byOwner.set(k, [...(byOwner.get(k) ?? []), i]); }
    const sections: ReportSection[] = [...byOwner].map(([owner, list]) => ({ key: owner, title: owner, empty: '', items: list }));
    return { kind, title: 'Overdue commitments', organization: org.name, generatedAt, total: items.length, sections };
  }
}

@Controller('organizations/:orgId/reports')
export class ReportsController {
  constructor(private readonly s: ReportsService) {}
  @Get(':kind') @RequireOrgRole('TEAM_LEAD')
  async get(@Param('orgId') orgId: string, @Param('kind') kind: string, @Query() q: ReportQuery) {
    if (!KINDS.includes(kind as Kind)) throw new NotFoundException({ code: 'REPORT_NOT_FOUND', message: 'Unknown report.' });
    return { data: await this.s.build(orgId, kind as Kind, q) };
  }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
