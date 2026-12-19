import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { aiProcessingJobs, documents, extractedItems, meetings, organizationMembers, users } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertVisible } from '../common/scope.js';

class ProcessDto {
  /** "auto" uses the server's configured provider (Ollama/Gemini) and falls back to rules if it is unavailable. */
  @IsOptional() @IsIn(['auto', 'rules']) provider?: 'auto' | 'rules';
}
class ItemsQuery {
  @IsOptional() @IsIn(['PENDING', 'CONFIRMED', 'REJECTED', 'AMBIGUOUS', 'MERGED', 'ALL']) status?: string;
}

import { WorkerTrigger } from '../hosting/worker-trigger.js';

const ACTIVE = ['QUEUED', 'RUNNING'] as const;

@Injectable()
export class ExtractionService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly trigger: WorkerTrigger) {}

  private async meeting(orgId: string, id: string) {
    const [m] = await this.db.select({ id: meetings.id, status: meetings.status, projectId: meetings.projectId }).from(meetings)
      .where(and(eq(meetings.id, id), eq(meetings.organizationId, orgId), isNull(meetings.deletedAt))).limit(1);
    if (!m) throw new NotFoundException({ code: 'MEETING_NOT_FOUND', message: 'Meeting not found.' });
    assertVisible(m.projectId, 'Meeting');
    return m;
  }

  async enqueue(orgId: string, actorId: string, meetingId: string, provider: 'auto' | 'rules' = 'auto') {
    await this.meeting(orgId, meetingId);
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(documents).where(eq(documents.meetingId, meetingId));
    if (n === 0) throw new ConflictException({ code: 'NO_TRANSCRIPT', message: 'Add a transcript or notes before processing.' });
    const active = await this.db.select({ id: aiProcessingJobs.id }).from(aiProcessingJobs)
      .where(and(eq(aiProcessingJobs.meetingId, meetingId), inArray(aiProcessingJobs.status, [...ACTIVE]))).limit(1);
    if (active.length) throw new ConflictException({ code: 'ALREADY_PROCESSING', message: 'This meeting is already being processed.' });
    const job = await this.db.transaction(async (tx) => {
      const [j] = await tx.insert(aiProcessingJobs).values({ organizationId: orgId, meetingId, requestedBy: actorId, requestedProvider: provider }).returning();
      await tx.update(meetings).set({ status: 'PROCESSING' }).where(eq(meetings.id, meetingId));
      await this.audit.record({ organizationId: orgId, actorId, action: 'meeting.processing_requested', entityType: 'meeting', entityId: meetingId, metadata: { jobId: j.id, provider } }, tx);
      return j;
    });
    this.trigger.kick();
    return job;
  }

  async latestJob(orgId: string, meetingId: string) {
    await this.meeting(orgId, meetingId);
    const [j] = await this.db.select().from(aiProcessingJobs).where(eq(aiProcessingJobs.meetingId, meetingId)).orderBy(desc(aiProcessingJobs.createdAt)).limit(1);
    return j ?? null;
  }

  async items(orgId: string, meetingId: string, status = 'ALL') {
    await this.meeting(orgId, meetingId);
    const conds = [eq(extractedItems.meetingId, meetingId), eq(extractedItems.organizationId, orgId)];
    if (status !== 'ALL') conds.push(eq(extractedItems.reviewStatus, status as 'PENDING'));
    return this.db.select({
      id: extractedItems.id, type: extractedItems.type, description: extractedItems.description,
      ownerText: extractedItems.ownerText, ownerMemberId: extractedItems.ownerMemberId, ownerName: users.displayName,
      deadlineExpression: extractedItems.deadlineExpression, deadlineResolved: extractedItems.deadlineResolved, deadlineConfidence: extractedItems.deadlineConfidence,
      condition: extractedItems.condition, dependsOnText: extractedItems.dependsOnText,
      evidenceText: extractedItems.evidenceText, speaker: extractedItems.speaker, lineNumber: extractedItems.lineNumber,
      documentId: extractedItems.documentId, confidence: extractedItems.confidence, signals: extractedItems.signals,
      explicitFields: extractedItems.explicitFields, reviewStatus: extractedItems.reviewStatus, jobId: extractedItems.jobId, createdAt: extractedItems.createdAt,
    }).from(extractedItems)
      .leftJoin(organizationMembers, eq(organizationMembers.id, extractedItems.ownerMemberId))
      .leftJoin(users, eq(users.id, organizationMembers.userId))
      .innerJoin(documents, eq(documents.id, extractedItems.documentId))
      .where(and(...conds)).orderBy(asc(documents.createdAt), asc(extractedItems.lineNumber));
  }
}

@Controller('organizations/:orgId/meetings/:id')
export class ExtractionController {
  constructor(private readonly s: ExtractionService) {}

  @Post('process') @RequireOrgRole('TEAM_LEAD') @HttpCode(202)
  async process(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: ProcessDto) {
    return { data: await this.s.enqueue(orgId, u.id, id, dto.provider) };
  }

  @Get('processing') @RequireOrgRole('VIEWER')
  async job(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.latestJob(orgId, id) }; }

  @Get('extracted-items') @RequireOrgRole('VIEWER')
  async items(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Query() q: ItemsQuery) { return { data: await this.s.items(orgId, id, q.status) }; }
}

@Module({ controllers: [ExtractionController], providers: [ExtractionService] })
export class ExtractionModule {}
