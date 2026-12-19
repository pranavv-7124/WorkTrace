import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import {
  commitmentEvidence, commitmentStatusHistory, commitments, decisions, documents, extractedItems, meetings,
  organizationMembers, projects, reviewActions, users,
} from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertInOrg } from '../common/tenancy.js';
import { assertMember } from '../common/members.js';
import { scoped } from '../common/scope.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);
const COMMITMENT_TYPES = ['COMMITMENT', 'CONDITIONAL_COMMITMENT', 'POTENTIAL_COMMITMENT'] as const;
const REVIEWABLE = ['PENDING', 'AMBIGUOUS'] as const;

class ListQuery {
  @IsOptional() @IsIn(['PENDING', 'AMBIGUOUS', 'CONFIRMED', 'REJECTED', 'MERGED']) status?: 'PENDING' | 'AMBIGUOUS' | 'CONFIRMED' | 'REJECTED' | 'MERGED';
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() meetingId?: string;
  @IsOptional() @IsIn(['COMMITMENT', 'CONDITIONAL_COMMITMENT', 'POTENTIAL_COMMITMENT', 'DECISION', 'BLOCKER', 'DEPENDENCY']) type?: string;
}
class ConfirmDto {
  @Transform(trim) @IsString() @Length(3, 300, { message: 'Title must be 3 to 300 characters.' }) title!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) deadline?: string | null;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(300) condition?: string | null;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
class NoteDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
class AmbiguousDto {
  @Transform(trim) @IsString() @Length(3, 1000, { message: 'Say what is unclear (at least 3 characters).' }) note!: string;
}
class MergeDto {
  @IsUUID() targetItemId!: string;
}

@Injectable()
export class ReviewService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  private select() {
    return this.db.select({
      id: extractedItems.id, type: extractedItems.type, description: extractedItems.description,
      ownerText: extractedItems.ownerText, ownerMemberId: extractedItems.ownerMemberId, ownerName: users.displayName,
      deadlineExpression: extractedItems.deadlineExpression, deadlineResolved: extractedItems.deadlineResolved, deadlineConfidence: extractedItems.deadlineConfidence,
      condition: extractedItems.condition, dependsOnText: extractedItems.dependsOnText, evidenceText: extractedItems.evidenceText,
      speaker: extractedItems.speaker, lineNumber: extractedItems.lineNumber, documentId: extractedItems.documentId,
      confidence: extractedItems.confidence, signals: extractedItems.signals, explicitFields: extractedItems.explicitFields,
      reviewStatus: extractedItems.reviewStatus, reviewNote: extractedItems.reviewNote, reviewedAt: extractedItems.reviewedAt, mergedIntoId: extractedItems.mergedIntoId,
      meetingId: meetings.id, meetingTitle: meetings.title, meetingDate: meetings.meetingDate, projectId: projects.id, projectName: projects.name,
      documentName: documents.originalFilename, createdAt: extractedItems.createdAt,
      commitmentId: sql<string | null>`(select id from ${commitments} where ${commitments.sourceItemId} = ${extractedItems.id})`,
      decisionId: sql<string | null>`(select id from ${decisions} where ${decisions.sourceItemId} = ${extractedItems.id})`,
    }).from(extractedItems)
      .innerJoin(meetings, eq(meetings.id, extractedItems.meetingId))
      .innerJoin(projects, eq(projects.id, meetings.projectId))
      .innerJoin(documents, eq(documents.id, extractedItems.documentId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, extractedItems.ownerMemberId))
      .leftJoin(users, eq(users.id, organizationMembers.userId));
  }

  async list(orgId: string, q: ListQuery) {
    const conds: SQL[] = [eq(extractedItems.organizationId, orgId), sql`${meetings.deletedAt} is null`];
    const vis = scoped(meetings.projectId); if (vis) conds.push(vis);
    conds.push(eq(extractedItems.reviewStatus, q.status ?? 'PENDING'));
    if (q.projectId) conds.push(eq(meetings.projectId, q.projectId));
    if (q.meetingId) conds.push(eq(extractedItems.meetingId, q.meetingId));
    if (q.type) conds.push(eq(extractedItems.type, q.type as 'COMMITMENT'));
    const items = await this.select().where(and(...conds))
      .orderBy(desc(meetings.meetingDate), asc(documents.createdAt), asc(extractedItems.lineNumber)).limit(300);
    const counts = await this.db.select({ status: extractedItems.reviewStatus, n: sql<number>`count(*)::int` })
      .from(extractedItems).innerJoin(meetings, eq(meetings.id, extractedItems.meetingId))
      .where(and(eq(extractedItems.organizationId, orgId), sql`${meetings.deletedAt} is null`, scoped(meetings.projectId)))
      .groupBy(extractedItems.reviewStatus);
    return { items, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
  }

  async pendingCount(orgId: string) {
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(extractedItems)
      .innerJoin(meetings, eq(meetings.id, extractedItems.meetingId))
      .where(and(eq(extractedItems.organizationId, orgId), eq(extractedItems.reviewStatus, 'PENDING'), sql`${meetings.deletedAt} is null`, scoped(meetings.projectId)));
    return n;
  }

  async get(orgId: string, id: string) {
    const [item] = await this.select().where(and(eq(extractedItems.id, id), eq(extractedItems.organizationId, orgId), scoped(meetings.projectId))).limit(1);
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Suggestion not found.' });
    // A few lines around the evidence, so reviewers see the context without opening the transcript.
    const [doc] = await this.db.select({ text: documents.textContent }).from(documents).where(eq(documents.id, item.documentId));
    const lines = (doc?.text ?? '').split('\n');
    const at = (item.lineNumber ?? 1) - 1;
    const from = Math.max(0, at - 3);
    const context = lines.slice(from, Math.min(lines.length, at + 4)).map((text, i) => ({ number: from + i + 1, text }));
    const history = await this.db.select({
      id: reviewActions.id, action: reviewActions.action, changes: reviewActions.changes, note: reviewActions.note,
      createdAt: reviewActions.createdAt, actorName: users.displayName,
    }).from(reviewActions).innerJoin(users, eq(users.id, reviewActions.actorId))
      .where(eq(reviewActions.itemId, id)).orderBy(asc(reviewActions.createdAt));
    return { ...item, context, history };
  }

  private async lockItem(tx: Database, orgId: string, id: string) {
    const [item] = await tx.select().from(extractedItems)
      .where(and(eq(extractedItems.id, id), eq(extractedItems.organizationId, orgId),
        scoped(sql`(select ${meetings.projectId} from ${meetings} where ${meetings.id} = ${extractedItems.meetingId})` as never))).for('update').limit(1);
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Suggestion not found.' });
    return item;
  }

  private assertReviewable(status: string) {
    if (!(REVIEWABLE as readonly string[]).includes(status)) {
      throw new ConflictException({ code: 'ALREADY_REVIEWED', message: `This suggestion was already ${status.toLowerCase()}. Reopen it first if it needs another look.` });
    }
  }

  /**
   * Confirming is the only way an AI suggestion becomes an organizational record.
   * Commitment types → commitment; DECISION → decision; BLOCKER / DEPENDENCY → acknowledged
   * (they are linked to commitments in the dependency phase).
   */
  async confirm(orgId: string, actor: AuthUser, id: string, dto: ConfirmDto) {
    await assertMember(this.db, orgId, dto.ownerMemberId);
    await assertInOrg(this.db, projects, dto.projectId, orgId, 'project');
    const result = await this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx as unknown as Database, orgId, id);
      this.assertReviewable(item.reviewStatus);
      const [meeting] = await tx.select({ projectId: meetings.projectId, meetingDate: meetings.meetingDate }).from(meetings).where(eq(meetings.id, item.meetingId));
      const projectId = dto.projectId ?? meeting.projectId;
      const isCommitment = (COMMITMENT_TYPES as readonly string[]).includes(item.type);
      if (isCommitment && !dto.ownerMemberId) {
        throw new BadRequestException({ code: 'OWNER_REQUIRED', message: 'Choose who owns this commitment before confirming it.', fieldErrors: [{ field: 'ownerMemberId', message: 'Choose an owner.' }] });
      }

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const diff = (field: string, from: unknown, to: unknown) => { if ((from ?? null) !== (to ?? null)) changes[field] = { from: from ?? null, to: to ?? null }; };
      diff('title', item.description, dto.title);
      diff('owner', item.ownerMemberId, dto.ownerMemberId);
      diff('deadline', item.deadlineResolved, dto.deadline);
      if (item.condition || dto.condition) diff('condition', item.condition, dto.condition);

      let createdId: string | null = null;
      let entity: 'commitment' | 'decision' | null = null;
      if (isCommitment) {
        const [c] = await tx.insert(commitments).values({
          organizationId: orgId, projectId, meetingId: item.meetingId, sourceItemId: item.id, title: dto.title, description: dto.description,
          ownerMemberId: dto.ownerMemberId!, createdBy: actor.id, deadline: dto.deadline ?? null, deadlineExpression: item.deadlineExpression,
          condition: dto.condition ?? item.condition, priority: dto.priority ?? 'MEDIUM', status: 'CONFIRMED', verificationState: 'CONFIRMED_FROM_AI',
          confirmedBy: actor.id, confirmedAt: new Date(),
        }).returning({ id: commitments.id });
        await tx.insert(commitmentStatusHistory).values({ commitmentId: c.id, fromStatus: null, toStatus: 'CONFIRMED', changedBy: actor.id, reason: 'Confirmed from meeting review' });
        await tx.insert(commitmentEvidence).values({ commitmentId: c.id, kind: 'SOURCE_QUOTE', documentId: item.documentId, quote: item.evidenceText, lineNumber: item.lineNumber, addedBy: actor.id });
        createdId = c.id; entity = 'commitment';
      } else if (item.type === 'DECISION') {
        const [d] = await tx.insert(decisions).values({
          organizationId: orgId, projectId, meetingId: item.meetingId, sourceItemId: item.id, title: dto.title, description: dto.description,
          ownerMemberId: dto.ownerMemberId ?? null, decisionDate: meeting.meetingDate.toISOString().slice(0, 10),
          evidenceText: item.evidenceText, documentId: item.documentId, lineNumber: item.lineNumber, createdBy: actor.id,
        }).returning({ id: decisions.id });
        createdId = d.id; entity = 'decision';
      }
      await tx.update(extractedItems).set({ reviewStatus: 'CONFIRMED', reviewedBy: actor.id, reviewedAt: new Date(), reviewNote: dto.note ?? null }).where(eq(extractedItems.id, id));
      await tx.insert(reviewActions).values({ organizationId: orgId, itemId: id, action: entity ? 'CONFIRMED' : 'ACKNOWLEDGED', actorId: actor.id, changes, note: dto.note ?? null });
      await this.audit.record({ organizationId: orgId, actorId: actor.id, action: `review.confirmed`, entityType: 'extracted_item', entityId: id, metadata: { createdEntity: entity, createdId, changedFields: Object.keys(changes) } }, tx);
      return { itemId: id, entity, id: createdId };
    });
    return result;
  }

  private async simpleTransition(orgId: string, actor: AuthUser, id: string, to: 'REJECTED' | 'AMBIGUOUS', action: 'REJECTED' | 'MARKED_AMBIGUOUS', note?: string) {
    return this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx as unknown as Database, orgId, id);
      this.assertReviewable(item.reviewStatus);
      if (to === 'AMBIGUOUS' && item.reviewStatus === 'AMBIGUOUS') throw new ConflictException({ code: 'ALREADY_AMBIGUOUS', message: 'Already marked as ambiguous.' });
      await tx.update(extractedItems).set({ reviewStatus: to, reviewedBy: actor.id, reviewedAt: new Date(), reviewNote: note ?? null }).where(eq(extractedItems.id, id));
      await tx.insert(reviewActions).values({ organizationId: orgId, itemId: id, action, actorId: actor.id, note: note ?? null });
      await this.audit.record({ organizationId: orgId, actorId: actor.id, action: `review.${action.toLowerCase()}`, entityType: 'extracted_item', entityId: id }, tx);
      return { itemId: id, reviewStatus: to };
    });
  }

  reject(orgId: string, actor: AuthUser, id: string, note?: string) { return this.simpleTransition(orgId, actor, id, 'REJECTED', 'REJECTED', note); }
  ambiguous(orgId: string, actor: AuthUser, id: string, note: string) { return this.simpleTransition(orgId, actor, id, 'AMBIGUOUS', 'MARKED_AMBIGUOUS', note); }

  async merge(orgId: string, actor: AuthUser, id: string, targetId: string) {
    if (id === targetId) throw new BadRequestException({ code: 'MERGE_SELF', message: 'Choose a different suggestion to merge into.' });
    return this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx as unknown as Database, orgId, id);
      const target = await this.lockItem(tx as unknown as Database, orgId, targetId);
      this.assertReviewable(item.reviewStatus);
      if (target.meetingId !== item.meetingId) throw new BadRequestException({ code: 'MERGE_OTHER_MEETING', message: 'Only suggestions from the same meeting can be merged.' });
      if (target.reviewStatus === 'MERGED' || target.reviewStatus === 'REJECTED') throw new ConflictException({ code: 'MERGE_TARGET_CLOSED', message: 'You can only merge into an open or confirmed suggestion.' });
      await tx.update(extractedItems).set({ reviewStatus: 'MERGED', mergedIntoId: targetId, reviewedBy: actor.id, reviewedAt: new Date() }).where(eq(extractedItems.id, id));
      await tx.insert(reviewActions).values({ organizationId: orgId, itemId: id, action: 'MERGED', actorId: actor.id, changes: { mergedInto: { from: null, to: targetId } } });
      return { itemId: id, reviewStatus: 'MERGED', mergedIntoId: targetId };
    });
  }

  async reopen(orgId: string, actor: AuthUser, id: string) {
    return this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx as unknown as Database, orgId, id);
      if (!['REJECTED', 'AMBIGUOUS', 'MERGED'].includes(item.reviewStatus)) {
        throw new ConflictException({ code: 'CANNOT_REOPEN', message: item.reviewStatus === 'CONFIRMED' ? 'Confirmed suggestions are now records. Change the commitment or decision instead.' : 'Only rejected, ambiguous or merged suggestions can be reopened.' });
      }
      await tx.update(extractedItems).set({ reviewStatus: 'PENDING', mergedIntoId: null, reviewNote: null }).where(eq(extractedItems.id, id));
      await tx.insert(reviewActions).values({ organizationId: orgId, itemId: id, action: 'REOPENED', actorId: actor.id });
      return { itemId: id, reviewStatus: 'PENDING' };
    });
  }
}

@Controller('organizations/:orgId/review')
export class ReviewController {
  constructor(private readonly s: ReviewService) {}

  @Get() @RequireOrgRole('TEAM_LEAD')
  async list(@Param('orgId') orgId: string, @Query() q: ListQuery) { return { data: await this.s.list(orgId, q) }; }

  @Get('pending-count') @RequireOrgRole('VIEWER')
  async count(@Param('orgId') orgId: string) { return { data: { pending: await this.s.pendingCount(orgId) } }; }

  @Get(':id') @RequireOrgRole('TEAM_LEAD')
  async get(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.get(orgId, id) }; }

  @Post(':id/confirm') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async confirm(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: ConfirmDto) { return { data: await this.s.confirm(orgId, u, id, dto) }; }

  @Post(':id/reject') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async reject(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: NoteDto) { return { data: await this.s.reject(orgId, u, id, dto.note) }; }

  @Post(':id/ambiguous') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async ambiguous(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: AmbiguousDto) { return { data: await this.s.ambiguous(orgId, u, id, dto.note) }; }

  @Post(':id/merge') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async merge(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: MergeDto) { return { data: await this.s.merge(orgId, u, id, dto.targetItemId) }; }

  @Post(':id/reopen') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async reopen(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return { data: await this.s.reopen(orgId, u, id) }; }
}

@Module({ controllers: [ReviewController], providers: [ReviewService], exports: [ReviewService] })
export class ReviewModule {}

