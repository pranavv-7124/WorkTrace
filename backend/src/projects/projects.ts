import { Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { and, asc, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { departments, meetings, organizationMembers, projectMembers, projects, teams, users } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertInOrg, isUniqueViolation } from '../common/tenancy.js';
import { admitToScope, assertPlacement, assertVisible, scoped } from '../common/scope.js';
import { assertMember } from '../common/members.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);
export const PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'] as const;

class CreateProjectDto {
  @Transform(trim) @IsString() @Length(2, 160, { message: 'Name must be 2 to 160 characters.' }) name!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @Transform(emptyToNull) @IsUUID() departmentId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsUUID() teamId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) startDate?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) targetDate?: string | null;
}
class ProjectMembersDto { @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds!: string[]; }
class UpdateProjectDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160, { message: 'Name must be 2 to 160 characters.' }) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @Transform(emptyToNull) @IsUUID() departmentId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsUUID() teamId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsUUID() ownerMemberId?: string | null;
  @IsOptional() @IsIn(PROJECT_STATUSES) status?: (typeof PROJECT_STATUSES)[number];
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) startDate?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsDateString({}, { message: 'Enter a valid date.' }) targetDate?: string | null;
}
class ListProjectsQuery {
  @IsOptional() @IsIn(PROJECT_STATUSES) status?: (typeof PROJECT_STATUSES)[number];
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

const duplicate = () => new ConflictException({ code: 'DUPLICATE_NAME', message: 'A project with this name already exists.' });

@Injectable()
export class ProjectsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  private baseSelect() {
    return this.db.select({
      id: projects.id, name: projects.name, description: projects.description, status: projects.status,
      startDate: projects.startDate, targetDate: projects.targetDate, createdAt: projects.createdAt, updatedAt: projects.updatedAt,
      departmentId: projects.departmentId, departmentName: departments.name,
      teamId: projects.teamId, teamName: sql<string | null>`(select t.name from teams t where t.id = ${projects.teamId})`,
      ownerMemberId: projects.ownerMemberId, ownerName: users.displayName,
      meetingCount: sql<number>`(select count(*)::int from ${meetings} where ${meetings.projectId} = ${projects.id} and ${meetings.deletedAt} is null)`,
      lastMeetingAt: sql<string | null>`(select max(${meetings.meetingDate}) from ${meetings} where ${meetings.projectId} = ${projects.id} and ${meetings.deletedAt} is null)`,
    }).from(projects)
      .leftJoin(departments, eq(departments.id, projects.departmentId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, projects.ownerMemberId))
      .leftJoin(users, eq(users.id, organizationMembers.userId));
  }

  list(orgId: string, q: ListProjectsQuery) {
    const conds: SQL[] = [eq(projects.organizationId, orgId), isNull(projects.deletedAt)];
    if (q.status) conds.push(eq(projects.status, q.status));
    if (q.departmentId) conds.push(eq(projects.departmentId, q.departmentId));
    const vis = scoped(projects.id); if (vis) conds.push(vis);
    if (q.q) conds.push(or(ilike(projects.name, `%${q.q}%`), ilike(projects.description, `%${q.q}%`))!);
    return this.baseSelect().where(and(...conds)).orderBy(asc(sql`case ${projects.status} when 'ACTIVE' then 0 when 'ON_HOLD' then 1 when 'COMPLETED' then 2 else 3 end`), desc(projects.updatedAt));
  }

  async get(orgId: string, id: string) {
    assertVisible(id, 'Project');
    const [p] = await this.baseSelect().where(and(eq(projects.id, id), eq(projects.organizationId, orgId), isNull(projects.deletedAt))).limit(1);
    if (!p) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    return p;
  }

  private async checkRefs(orgId: string, dto: { departmentId?: string | null; teamId?: string | null; ownerMemberId?: string | null; startDate?: string | null; targetDate?: string | null }) {
    await assertInOrg(this.db, departments, dto.departmentId, orgId, 'department');
    await assertInOrg(this.db, teams, dto.teamId, orgId, 'team');
    await assertMember(this.db, orgId, dto.ownerMemberId);
    if (dto.startDate && dto.targetDate && dto.targetDate < dto.startDate) {
      throw new ConflictException({ code: 'INVALID_DATES', message: 'The target date must be on or after the start date.' });
    }
  }

  async create(orgId: string, actorId: string, dto: CreateProjectDto) {
    await this.checkRefs(orgId, dto);
    assertPlacement(dto.departmentId, dto.teamId);
    try {
      const [p] = await this.db.insert(projects).values({ organizationId: orgId, createdBy: actorId, ...dto }).returning({ id: projects.id });
      admitToScope(p.id);
      await this.audit.record({ organizationId: orgId, actorId, action: 'project.created', entityType: 'project', entityId: p.id });
      return this.get(orgId, p.id);
    } catch (e) { if (isUniqueViolation(e)) throw duplicate(); throw e; }
  }

  async update(orgId: string, actorId: string, id: string, dto: UpdateProjectDto) {
    const current = await this.get(orgId, id);
    await this.checkRefs(orgId, dto);
    if (dto.departmentId !== undefined || dto.teamId !== undefined) {
      assertPlacement(dto.departmentId === undefined ? current.departmentId : dto.departmentId, dto.teamId === undefined ? current.teamId : dto.teamId);
    }
    try {
      await this.db.update(projects).set(dto).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)));
    } catch (e) { if (isUniqueViolation(e)) throw duplicate(); throw e; }
    await this.audit.record({ organizationId: orgId, actorId, action: 'project.updated', entityType: 'project', entityId: id, metadata: { fields: Object.keys(dto) } });
    return this.get(orgId, id);
  }

  /** People added to this project directly, on top of its team and department. */
  async members(orgId: string, id: string) {
    await this.get(orgId, id);
    return this.db.select({ memberId: projectMembers.memberId, name: users.displayName, jobTitle: organizationMembers.jobTitle, status: organizationMembers.status, addedAt: projectMembers.createdAt })
      .from(projectMembers).innerJoin(organizationMembers, eq(organizationMembers.id, projectMembers.memberId)).innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(eq(projectMembers.projectId, id)).orderBy(asc(users.displayName));
  }

  /**
   * Replaces the list. Each person must be an active member the editor can see: managers add people from
   * their own teams and departments; admins (or anyone with organization-wide access) can add anyone.
   */
  async setMembers(orgId: string, actorId: string, id: string, memberIds: string[]) {
    await this.get(orgId, id);
    const wanted = [...new Set(memberIds)];
    const before = (await this.db.select({ id: projectMembers.memberId }).from(projectMembers).where(eq(projectMembers.projectId, id))).map((r) => r.id);
    // People already on the list stay even if the editor can't see them; only additions are checked.
    for (const m of wanted.filter((x) => !before.includes(x))) await assertMember(this.db, orgId, m);
    await this.db.transaction(async (tx) => {
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, id));
      if (wanted.length) await tx.insert(projectMembers).values(wanted.map((memberId) => ({ projectId: id, memberId, addedBy: actorId })));
      await this.audit.record({ organizationId: orgId, actorId, action: 'project.members_updated', entityType: 'project', entityId: id,
        metadata: { added: wanted.filter((x) => !before.includes(x)).length, removed: before.filter((x) => !wanted.includes(x)).length } }, tx);
    });
    return this.members(orgId, id);
  }

  /** Soft delete: the project's history stays for audits. */
  async remove(orgId: string, actorId: string, id: string) {
    await this.get(orgId, id);
    await this.db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, id));
    await this.audit.record({ organizationId: orgId, actorId, action: 'project.deleted', entityType: 'project', entityId: id });
  }
}

@Controller('organizations/:orgId/projects')
export class ProjectsController {
  constructor(private readonly s: ProjectsService) {}

  @Get() @RequireOrgRole('VIEWER')
  async list(@Param('orgId') orgId: string, @Query() q: ListProjectsQuery) { return { data: await this.s.list(orgId, q) }; }

  @Post() @RequireOrgRole('MANAGER')
  async create(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @Body() dto: CreateProjectDto) { return { data: await this.s.create(orgId, u.id, dto) }; }

  @Get(':id') @RequireOrgRole('VIEWER')
  async get(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.get(orgId, id) }; }

  @Patch(':id') @RequireOrgRole('MANAGER')
  async update(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: UpdateProjectDto) { return { data: await this.s.update(orgId, u.id, id, dto) }; }

  @Get(':id/members') @RequireOrgRole('VIEWER')
  async members(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.members(orgId, id) }; }

  @Put(':id/members') @RequireOrgRole('MANAGER')
  async setMembers(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: ProjectMembersDto) {
    return { data: await this.s.setMembers(orgId, u.id, id, dto.memberIds) };
  }

  @Delete(':id') @RequireOrgRole('MANAGER') @HttpCode(204)
  async remove(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.s.remove(orgId, u.id, id); }
}

@Module({ controllers: [ProjectsController], providers: [ProjectsService], exports: [ProjectsService] })
export class ProjectsModule {}
