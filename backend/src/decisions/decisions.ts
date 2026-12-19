import { Body, Controller, Get, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { and, desc, eq, ilike, isNull, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { decisions, documents, meetings, organizationMembers, projects, users } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertMember } from '../common/members.js';
import { scoped } from '../common/scope.js';

const STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'IMPLEMENTED', 'ABANDONED'] as const;
const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);

class ListQuery {
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}
class UpdateDto {
  @IsOptional() @IsIn(STATUSES) implementationStatus?: (typeof STATUSES)[number];
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @IsString() @Length(3, 300) title?: string;
}

@Injectable()
export class DecisionsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  private select() {
    return this.db.select({
      id: decisions.id, title: decisions.title, description: decisions.description, decisionDate: decisions.decisionDate,
      implementationStatus: decisions.implementationStatus, evidenceText: decisions.evidenceText, lineNumber: decisions.lineNumber,
      documentId: decisions.documentId, documentName: documents.originalFilename, ownerMemberId: decisions.ownerMemberId, ownerName: users.displayName,
      projectId: decisions.projectId, projectName: projects.name, meetingId: decisions.meetingId, meetingTitle: meetings.title,
      sourceItemId: decisions.sourceItemId, createdAt: decisions.createdAt,
    }).from(decisions)
      .innerJoin(projects, eq(projects.id, decisions.projectId))
      .leftJoin(meetings, eq(meetings.id, decisions.meetingId))
      .leftJoin(documents, eq(documents.id, decisions.documentId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, decisions.ownerMemberId))
      .leftJoin(users, eq(users.id, organizationMembers.userId));
  }

  list(orgId: string, q: ListQuery) {
    const conds: SQL[] = [eq(decisions.organizationId, orgId), isNull(decisions.deletedAt)];
    if (q.status) conds.push(eq(decisions.implementationStatus, q.status));
    if (q.projectId) conds.push(eq(decisions.projectId, q.projectId));
    const vis = scoped(decisions.projectId); if (vis) conds.push(vis);
    if (q.q) conds.push(ilike(decisions.title, `%${q.q}%`));
    return this.select().where(and(...conds)).orderBy(desc(decisions.decisionDate), desc(decisions.createdAt)).limit(300);
  }

  async get(orgId: string, id: string) {
    const [d] = await this.select().where(and(eq(decisions.id, id), eq(decisions.organizationId, orgId), isNull(decisions.deletedAt), scoped(decisions.projectId))).limit(1);
    if (!d) throw new NotFoundException({ code: 'DECISION_NOT_FOUND', message: 'Decision not found.' });
    return d;
  }

  async update(orgId: string, actor: AuthUser, id: string, dto: UpdateDto) {
    await this.get(orgId, id);
    await assertMember(this.db, orgId, dto.ownerMemberId);
    await this.db.update(decisions).set(dto).where(eq(decisions.id, id));
    await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'decision.updated', entityType: 'decision', entityId: id, metadata: { fields: Object.keys(dto) } });
    return this.get(orgId, id);
  }
}

@Controller('organizations/:orgId/decisions')
export class DecisionsController {
  constructor(private readonly s: DecisionsService) {}

  @Get() @RequireOrgRole('VIEWER')
  async list(@Param('orgId') orgId: string, @Query() q: ListQuery) { return { data: await this.s.list(orgId, q) }; }

  @Get(':id') @RequireOrgRole('VIEWER')
  async get(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.get(orgId, id) }; }

  @Patch(':id') @RequireOrgRole('MANAGER')
  async update(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: UpdateDto) { return { data: await this.s.update(orgId, u, id, dto) }; }
}

@Module({ controllers: [DecisionsController], providers: [DecisionsService] })
export class DecisionsModule {}
