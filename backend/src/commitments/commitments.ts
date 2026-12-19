import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, MaxLength, Min } from 'class-validator';
import { aliasedTable, and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import {
  commitmentChanges, commitmentComments, commitmentEvidence, commitmentStatusHistory, commitments, documents, meetings,
  organizationMembers, projects, users,
} from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentOrg, CurrentUser, RequireOrgRole, type AuthUser, type OrgContext } from '../common/security/decorators.js';
import { hasRole } from '../common/security/roles.js';
import { assertInOrg } from '../common/tenancy.js';
import { assertMember } from '../common/members.js';
import { assertVisible, scoped } from '../common/scope.js';

export type CStatus = 'DRAFT' | 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'CANCELLED' | 'REJECTED';

/** Allowed status moves. Anything else is refused, so the history always tells a coherent story. */
export const TRANSITIONS: Record<CStatus, CStatus[]> = {
  DRAFT: ['PENDING_CONFIRMATION', 'CONFIRMED', 'CANCELLED'],
  PENDING_CONFIRMATION: ['CONFIRMED', 'REJECTED'],
  CONFIRMED: ['IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['BLOCKED', 'COMPLETED', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  COMPLETED: ['IN_PROGRESS'],
  CANCELLED: ['CONFIRMED'],
  REJECTED: [],
};
const REASON_REQUIRED: CStatus[] = ['BLOCKED', 'CANCELLED'];
const OPEN: CStatus[] = ['CONFIRMED', 'IN_PROGRESS', 'BLOCKED'];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);

class ListQuery {
  @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all';
  @IsOptional() @IsIn(['open', 'CONFIRMED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED']) status?: string;
  @IsOptional() @IsIn(['overdue', 'week', 'none']) due?: 'overdue' | 'week' | 'none';
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() ownerMemberId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}
class CreateDto {
  @Transform(trim) @IsString() @Length(3, 300, { message: 'Title must be 3 to 300 characters.' }) title!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(4000) description?: string;
  @IsUUID('all', { message: 'Choose a project.' }) projectId!: string;
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) deadline?: string | null;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}
class UpdateDto {
  @IsOptional() @Transform(trim) @IsString() @Length(3, 300, { message: 'Title must be 3 to 300 characters.' }) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) deadline?: string | null;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  @IsOptional() @IsInt() @Min(1) version?: number;
}
class StatusDto {
  @IsIn(['CONFIRMED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED']) to!: CStatus;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) reason?: string;
}
class CommentDto {
  @Transform(trim) @IsString() @Length(1, 4000, { message: 'Write a comment.' }) body!: string;
}
class EvidenceDto {
  @IsIn(['LINK', 'NOTE']) kind!: 'LINK' | 'NOTE';
  @IsOptional() @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: 'Enter a full link starting with https://' }) url?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) note?: string;
}

const owner = aliasedTable(users, 'owner_user');

@Injectable()
export class CommitmentsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  private select() {
    return this.db.select({
      id: commitments.id, title: commitments.title, description: commitments.description, status: commitments.status, priority: commitments.priority,
      deadline: commitments.deadline, deadlineExpression: commitments.deadlineExpression, deadlineChanges: commitments.deadlineChanges, condition: commitments.condition,
      verificationState: commitments.verificationState, ownerMemberId: commitments.ownerMemberId, ownerName: owner.displayName,
      projectId: commitments.projectId, projectName: projects.name, meetingId: commitments.meetingId, meetingTitle: meetings.title,
      sourceItemId: commitments.sourceItemId, confirmedAt: commitments.confirmedAt, completedAt: commitments.completedAt,
      lastProgressAt: commitments.lastProgressAt, version: commitments.version, createdAt: commitments.createdAt, updatedAt: commitments.updatedAt,
      commentCount: sql<number>`(select count(*)::int from ${commitmentComments} where ${commitmentComments.commitmentId} = ${commitments.id})`,
    }).from(commitments)
      .innerJoin(projects, eq(projects.id, commitments.projectId))
      .leftJoin(meetings, eq(meetings.id, commitments.meetingId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, commitments.ownerMemberId))
      .leftJoin(owner, eq(owner.id, organizationMembers.userId));
  }

  async list(orgId: string, myMemberId: string, q: ListQuery) {
    const conds: SQL[] = [eq(commitments.organizationId, orgId), isNull(commitments.deletedAt)];
    if (q.scope === 'mine') conds.push(eq(commitments.ownerMemberId, myMemberId));
    const vis = scoped(commitments.projectId); if (vis) conds.push(vis);
    if (q.ownerMemberId) conds.push(eq(commitments.ownerMemberId, q.ownerMemberId));
    if (q.projectId) conds.push(eq(commitments.projectId, q.projectId));
    if (q.status === 'open') conds.push(inArray(commitments.status, OPEN));
    else if (q.status) conds.push(eq(commitments.status, q.status as CStatus));
    const today = new Date().toISOString().slice(0, 10);
    const week = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    if (q.due === 'overdue') conds.push(lt(commitments.deadline, today), inArray(commitments.status, OPEN));
    if (q.due === 'week') conds.push(gte(commitments.deadline, today), lte(commitments.deadline, week), inArray(commitments.status, OPEN));
    if (q.due === 'none') conds.push(isNull(commitments.deadline));
    if (q.q) conds.push(ilike(commitments.title, `%${q.q}%`));
    return this.select().where(and(...conds))
      .orderBy(sql`case when ${commitments.status} in ('COMPLETED','CANCELLED','REJECTED') then 1 else 0 end`, sql`${commitments.deadline} asc nulls last`, desc(commitments.createdAt))
      .limit(300);
  }

  async summary(orgId: string, myMemberId: string) {
    const today = new Date().toISOString().slice(0, 10);
    const week = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const [r] = await this.db.select({
      mineOpen: sql<number>`count(*) filter (where ${commitments.ownerMemberId} = ${myMemberId} and ${commitments.status} in ('CONFIRMED','IN_PROGRESS','BLOCKED'))::int`,
      mineOverdue: sql<number>`count(*) filter (where ${commitments.ownerMemberId} = ${myMemberId} and ${commitments.status} in ('CONFIRMED','IN_PROGRESS','BLOCKED') and ${commitments.deadline} < ${today})::int`,
      mineDueWeek: sql<number>`count(*) filter (where ${commitments.ownerMemberId} = ${myMemberId} and ${commitments.status} in ('CONFIRMED','IN_PROGRESS','BLOCKED') and ${commitments.deadline} between ${today} and ${week})::int`,
      orgOpen: sql<number>`count(*) filter (where ${commitments.status} in ('CONFIRMED','IN_PROGRESS','BLOCKED'))::int`,
      orgOverdue: sql<number>`count(*) filter (where ${commitments.status} in ('CONFIRMED','IN_PROGRESS','BLOCKED') and ${commitments.deadline} < ${today})::int`,
      orgBlocked: sql<number>`count(*) filter (where ${commitments.status} = 'BLOCKED')::int`,
      orgCompleted: sql<number>`count(*) filter (where ${commitments.status} = 'COMPLETED')::int`,
    }).from(commitments).where(and(eq(commitments.organizationId, orgId), isNull(commitments.deletedAt), scoped(commitments.projectId)));
    return r;
  }

  private async find(orgId: string, id: string) {
    const [c] = await this.select().where(and(eq(commitments.id, id), eq(commitments.organizationId, orgId), isNull(commitments.deletedAt), scoped(commitments.projectId))).limit(1);
    if (!c) throw new NotFoundException({ code: 'COMMITMENT_NOT_FOUND', message: 'Commitment not found.' });
    return c;
  }

  async get(orgId: string, id: string) {
    const c = await this.find(orgId, id);
    const actor = aliasedTable(users, 'actor');
    const [history, changes, comments, evidence] = await Promise.all([
      this.db.select({ id: commitmentStatusHistory.id, fromStatus: commitmentStatusHistory.fromStatus, toStatus: commitmentStatusHistory.toStatus, reason: commitmentStatusHistory.reason, createdAt: commitmentStatusHistory.createdAt, actorName: actor.displayName })
        .from(commitmentStatusHistory).innerJoin(actor, eq(actor.id, commitmentStatusHistory.changedBy)).where(eq(commitmentStatusHistory.commitmentId, id)).orderBy(asc(commitmentStatusHistory.createdAt)),
      this.db.select({ id: commitmentChanges.id, field: commitmentChanges.field, oldValue: commitmentChanges.oldValue, newValue: commitmentChanges.newValue, createdAt: commitmentChanges.createdAt, actorName: actor.displayName })
        .from(commitmentChanges).innerJoin(actor, eq(actor.id, commitmentChanges.changedBy)).where(eq(commitmentChanges.commitmentId, id)).orderBy(asc(commitmentChanges.createdAt)),
      this.db.select({ id: commitmentComments.id, body: commitmentComments.body, createdAt: commitmentComments.createdAt, authorName: actor.displayName, authorId: commitmentComments.authorId })
        .from(commitmentComments).innerJoin(actor, eq(actor.id, commitmentComments.authorId)).where(eq(commitmentComments.commitmentId, id)).orderBy(asc(commitmentComments.createdAt)),
      this.db.select({ id: commitmentEvidence.id, kind: commitmentEvidence.kind, documentId: commitmentEvidence.documentId, documentName: documents.originalFilename, quote: commitmentEvidence.quote, lineNumber: commitmentEvidence.lineNumber, url: commitmentEvidence.url, note: commitmentEvidence.note, createdAt: commitmentEvidence.createdAt, addedByName: actor.displayName })
        .from(commitmentEvidence).innerJoin(actor, eq(actor.id, commitmentEvidence.addedBy)).leftJoin(documents, eq(documents.id, commitmentEvidence.documentId))
        .where(eq(commitmentEvidence.commitmentId, id)).orderBy(asc(commitmentEvidence.createdAt)),
    ]);
    return { ...c, allowedTransitions: TRANSITIONS[c.status as CStatus], history, changes, comments, evidence };
  }

  private canManage(org: OrgContext) { return hasRole(org.role, 'TEAM_LEAD'); }
  private isOwner(org: OrgContext, c: { ownerMemberId: string | null }) { return c.ownerMemberId === org.memberId; }

  async create(orgId: string, actor: AuthUser, org: OrgContext, dto: CreateDto) {
    await assertInOrg(this.db, projects, dto.projectId, orgId, 'project');
    assertVisible(dto.projectId, 'Project');
    const ownerId = dto.ownerMemberId ?? org.memberId;
    if (!this.canManage(org) && ownerId !== org.memberId) throw new ForbiddenException({ code: 'ROLE_REQUIRED', message: 'You can only create commitments that you own.' });
    await assertMember(this.db, orgId, ownerId);
    const id = await this.db.transaction(async (tx) => {
      const [c] = await tx.insert(commitments).values({
        organizationId: orgId, projectId: dto.projectId, title: dto.title, description: dto.description, ownerMemberId: ownerId,
        createdBy: actor.id, deadline: dto.deadline ?? null, priority: dto.priority ?? 'MEDIUM', status: 'CONFIRMED', verificationState: 'MANUAL',
        confirmedBy: actor.id, confirmedAt: new Date(),
      }).returning({ id: commitments.id });
      await tx.insert(commitmentStatusHistory).values({ commitmentId: c.id, fromStatus: null, toStatus: 'CONFIRMED', changedBy: actor.id, reason: 'Created by hand' });
      await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'commitment.created', entityType: 'commitment', entityId: c.id }, tx);
      return c.id;
    });
    return this.get(orgId, id);
  }

  async update(orgId: string, actor: AuthUser, org: OrgContext, id: string, dto: UpdateDto) {
    const c = await this.find(orgId, id);
    const manager = this.canManage(org);
    if (!manager && !this.isOwner(org, c)) throw new ForbiddenException({ code: 'NOT_OWNER', message: 'Only the owner or a team lead can edit this commitment.' });
    if (!manager && (dto.ownerMemberId !== undefined || dto.deadline !== undefined)) {
      throw new ForbiddenException({ code: 'ROLE_REQUIRED', message: 'Ask a team lead to change the owner or deadline.' });
    }
    if (dto.version !== undefined && dto.version !== c.version) {
      throw new ConflictException({ code: 'STALE_VERSION', message: 'Someone else changed this commitment. Reload to see the latest version.' });
    }
    await assertMember(this.db, orgId, dto.ownerMemberId);
    const fields: [keyof UpdateDto, unknown][] = [['title', c.title], ['description', c.description], ['ownerMemberId', c.ownerMemberId], ['deadline', c.deadline], ['priority', c.priority]];
    const changed = fields.filter(([k, old]) => dto[k] !== undefined && (dto[k] ?? null) !== (old ?? null));
    if (!changed.length) return this.get(orgId, id);
    await this.db.transaction(async (tx) => {
      const patch: Partial<typeof commitments.$inferInsert> = { version: c.version + 1 };
      for (const [k] of changed) (patch as Record<string, unknown>)[k] = dto[k] ?? null;
      if (changed.some(([k]) => k === 'deadline')) patch.deadlineChanges = c.deadlineChanges + 1;
      await tx.update(commitments).set(patch).where(and(eq(commitments.id, id), eq(commitments.version, c.version)));
      await tx.insert(commitmentChanges).values(changed.map(([k, old]) => ({
        commitmentId: id, field: k === 'ownerMemberId' ? 'owner' : k, oldValue: old == null ? null : String(old), newValue: dto[k] == null ? null : String(dto[k]), changedBy: actor.id,
      })));
      await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'commitment.updated', entityType: 'commitment', entityId: id, metadata: { fields: changed.map(([k]) => k) } }, tx);
    });
    return this.get(orgId, id);
  }

  async changeStatus(orgId: string, actor: AuthUser, org: OrgContext, id: string, dto: StatusDto) {
    const c = await this.find(orgId, id);
    if (!this.canManage(org) && !this.isOwner(org, c)) throw new ForbiddenException({ code: 'NOT_OWNER', message: 'Only the owner or a team lead can change the status.' });
    const from = c.status as CStatus;
    if (!TRANSITIONS[from].includes(dto.to)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: `A ${from.toLowerCase().replace('_', ' ')} commitment can't be moved to ${dto.to.toLowerCase().replace('_', ' ')}.` });
    }
    const reopening = from === 'COMPLETED' || from === 'CANCELLED';
    if ((REASON_REQUIRED.includes(dto.to) || reopening) && !dto.reason) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: dto.to === 'BLOCKED' ? 'Say what is blocking it.' : 'Add a short reason.', fieldErrors: [{ field: 'reason', message: 'A reason is required.' }] });
    }
    await this.db.transaction(async (tx) => {
      await tx.update(commitments).set({
        status: dto.to, version: c.version + 1, lastProgressAt: new Date(),
        completedAt: dto.to === 'COMPLETED' ? new Date() : reopening ? null : undefined,
      }).where(eq(commitments.id, id));
      await tx.insert(commitmentStatusHistory).values({ commitmentId: id, fromStatus: from, toStatus: dto.to, changedBy: actor.id, reason: dto.reason ?? null });
      await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'commitment.status_changed', entityType: 'commitment', entityId: id, metadata: { from, to: dto.to } }, tx);
    });
    return this.get(orgId, id);
  }

  async comment(orgId: string, actor: AuthUser, id: string, body: string) {
    await this.find(orgId, id);
    await this.db.insert(commitmentComments).values({ commitmentId: id, authorId: actor.id, body });
    await this.db.update(commitments).set({ lastProgressAt: new Date() }).where(eq(commitments.id, id));
    return this.get(orgId, id);
  }

  async addEvidence(orgId: string, actor: AuthUser, org: OrgContext, id: string, dto: EvidenceDto) {
    const c = await this.find(orgId, id);
    if (!this.canManage(org) && !this.isOwner(org, c)) throw new ForbiddenException({ code: 'NOT_OWNER', message: 'Only the owner or a team lead can attach evidence.' });
    if (dto.kind === 'LINK' && !dto.url) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter a link.', fieldErrors: [{ field: 'url', message: 'Enter a link.' }] });
    if (dto.kind === 'NOTE' && !dto.note) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Write a note.', fieldErrors: [{ field: 'note', message: 'Write a note.' }] });
    await this.db.insert(commitmentEvidence).values({ commitmentId: id, kind: dto.kind, url: dto.url ?? null, note: dto.note ?? null, addedBy: actor.id });
    return this.get(orgId, id);
  }
}

@Controller('organizations/:orgId/commitments')
export class CommitmentsController {
  constructor(private readonly s: CommitmentsService) {}

  @Get() @RequireOrgRole('VIEWER')
  async list(@Param('orgId') orgId: string, @CurrentOrg() org: OrgContext, @Query() q: ListQuery) { return { data: await this.s.list(orgId, org.memberId, q) }; }

  @Get('summary') @RequireOrgRole('VIEWER')
  async summary(@Param('orgId') orgId: string, @CurrentOrg() org: OrgContext) { return { data: await this.s.summary(orgId, org.memberId) }; }

  @Post() @RequireOrgRole('EMPLOYEE')
  async create(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body() dto: CreateDto) { return { data: await this.s.create(orgId, u, org, dto) }; }

  @Get(':id') @RequireOrgRole('VIEWER')
  async get(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.get(orgId, id) }; }

  @Patch(':id') @RequireOrgRole('EMPLOYEE')
  async update(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body() dto: UpdateDto) { return { data: await this.s.update(orgId, u, org, id, dto) }; }

  @Post(':id/status') @RequireOrgRole('EMPLOYEE')
  async status(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body() dto: StatusDto) { return { data: await this.s.changeStatus(orgId, u, org, id, dto) }; }

  @Post(':id/comments') @RequireOrgRole('EMPLOYEE')
  async comment(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: CommentDto) { return { data: await this.s.comment(orgId, u, id, dto.body) }; }

  @Post(':id/evidence') @RequireOrgRole('EMPLOYEE')
  async evidence(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body() dto: EvidenceDto) { return { data: await this.s.addEvidence(orgId, u, org, id, dto) }; }
}

@Module({ controllers: [CommitmentsController], providers: [CommitmentsService], exports: [CommitmentsService] })
export class CommitmentsModule {}

