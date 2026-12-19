import { Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { departmentManagers, departments, organizationMembers, teamMembers, teams, users, projects } from '../database/schema/index.js';
import { ForbiddenException } from '@nestjs/common';
import { canSee, currentOrg, hasPermission, scoped } from '../common/scope.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertInOrg, isUniqueViolation } from '../common/tenancy.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class DepartmentDto {
  @Transform(trim) @IsString() @Length(2, 120, { message: 'Name must be 2 to 120 characters.' }) name!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) description?: string;
}
class UpdateDepartmentDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120, { message: 'Name must be 2 to 120 characters.' }) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) description?: string;
}
class TeamDto extends DepartmentDto {
  @IsOptional() @IsUUID() departmentId?: string | null;
}
class UpdateTeamDto extends UpdateDepartmentDto {
  @IsOptional() @IsUUID() departmentId?: string | null;
}
class DepartmentManagersDto {
  @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) memberIds!: string[];
}
class TeamMembersDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) memberIds!: string[];
}

const duplicate = (what: string) => new ConflictException({ code: 'DUPLICATE_NAME', message: `A ${what} with this name already exists.` });

const noStructureRight = () => new ForbiddenException({ code: 'PERMISSION_REQUIRED', message: 'Only admins, or managers an admin allowed to manage structure, can change departments and teams.' });

@Injectable()
export class StructureService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  /** Departments and teams are company structure: admins, or managers an admin trusted with it. */
  private assertStructureRight() { if (!hasPermission('MANAGE_STRUCTURE')) throw noStructureRight(); }

  listDepartments(orgId: string) {
    return this.db.select({
      id: departments.id, name: departments.name, description: departments.description, createdAt: departments.createdAt,
      teamCount: sql<number>`(select count(*)::int from teams t where t.department_id = "departments"."id")`,
      projectCount: sql<number>`(select count(*)::int from projects p where p.department_id = "departments"."id" and p.deleted_at is null)`,
      managers: sql<{ memberId: string; displayName: string }[]>`coalesce((select json_agg(json_build_object('memberId', dm.member_id, 'displayName', u.display_name) order by u.display_name)
        from department_managers dm join organization_members om on om.id = dm.member_id join users u on u.id = om.user_id where dm.department_id = "departments"."id"), '[]'::json)`,
    }).from(departments).where(and(eq(departments.organizationId, orgId), scoped(departments.id, 'departmentIds'))).orderBy(asc(departments.name));
  }

  async createDepartment(orgId: string, actorId: string, dto: DepartmentDto) {
    this.assertStructureRight();
    try {
      const [d] = await this.db.insert(departments).values({ organizationId: orgId, ...dto }).returning();
      await this.audit.record({ organizationId: orgId, actorId, action: 'department.created', entityType: 'department', entityId: d.id });
      return d;
    } catch (e) { if (isUniqueViolation(e)) throw duplicate('department'); throw e; }
  }

  async updateDepartment(orgId: string, id: string, dto: UpdateDepartmentDto) {
    this.assertStructureRight();
    try {
      const [d] = await this.db.update(departments).set(dto).where(and(eq(departments.id, id), eq(departments.organizationId, orgId))).returning();
      if (!d) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
      return d;
    } catch (e) { if (isUniqueViolation(e)) throw duplicate('department'); throw e; }
  }

  async deleteDepartment(orgId: string, actorId: string, id: string) {
    this.assertStructureRight();
    const [d] = await this.db.delete(departments).where(and(eq(departments.id, id), eq(departments.organizationId, orgId))).returning({ id: departments.id });
    if (!d) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    await this.audit.record({ organizationId: orgId, actorId, action: 'department.deleted', entityType: 'department', entityId: id });
  }

  async listTeams(orgId: string) {
    const rows = await this.db.select({
      id: teams.id, name: teams.name, description: teams.description, departmentId: teams.departmentId, departmentName: departments.name,
    }).from(teams).leftJoin(departments, eq(departments.id, teams.departmentId))
      .where(and(eq(teams.organizationId, orgId), scoped(teams.id, 'teamIds'))).orderBy(asc(teams.name));
    if (!rows.length) return [];
    const members = await this.db.select({
      teamId: teamMembers.teamId, memberId: organizationMembers.id, displayName: users.displayName,
    }).from(teamMembers)
      .innerJoin(organizationMembers, eq(organizationMembers.id, teamMembers.memberId))
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(inArray(teamMembers.teamId, rows.map((r) => r.id))).orderBy(asc(users.displayName));
    return rows.map((t) => ({ ...t, members: members.filter((m) => m.teamId === t.id).map(({ memberId, displayName }) => ({ memberId, displayName })) }));
  }

  async createTeam(orgId: string, actorId: string, dto: TeamDto) {
    this.assertStructureRight();
    await assertInOrg(this.db, departments, dto.departmentId, orgId, 'department');
    try {
      const [t] = await this.db.insert(teams).values({ organizationId: orgId, ...dto }).returning();
      await this.audit.record({ organizationId: orgId, actorId, action: 'team.created', entityType: 'team', entityId: t.id });
      return t;
    } catch (e) { if (isUniqueViolation(e)) throw duplicate('team'); throw e; }
  }

  async updateTeam(orgId: string, id: string, dto: UpdateTeamDto) {
    this.assertStructureRight();
    await assertInOrg(this.db, departments, dto.departmentId, orgId, 'department');
    try {
      const [t] = await this.db.update(teams).set(dto).where(and(eq(teams.id, id), eq(teams.organizationId, orgId))).returning();
      if (!t) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
      return t;
    } catch (e) { if (isUniqueViolation(e)) throw duplicate('team'); throw e; }
  }

  async deleteTeam(orgId: string, actorId: string, id: string) {
    this.assertStructureRight();
    const [t] = await this.db.delete(teams).where(and(eq(teams.id, id), eq(teams.organizationId, orgId))).returning({ id: teams.id });
    if (!t) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
    await this.audit.record({ organizationId: orgId, actorId, action: 'team.deleted', entityType: 'team', entityId: id });
  }

  /**
   * Replaces the team's member list. Admins and structure managers can staff any team; a manager can staff
   * teams in the departments they manage, with people they can already see or people not yet on any team.
   */
  async setTeamMembers(orgId: string, actorId: string, teamId: string, memberIds: string[]) {
    await assertInOrg(this.db, teams, teamId, orgId, 'team');
    const org = currentOrg();
    const [team] = await this.db.select({ departmentId: teams.departmentId }).from(teams).where(eq(teams.id, teamId));
    const structureRight = hasPermission('MANAGE_STRUCTURE');
    if (!structureRight) {
      if (!canSee(teamId, 'teamIds')) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
      if (org?.role !== 'MANAGER' || !team.departmentId || !org.scope.managedDepartmentIds.includes(team.departmentId)) {
        throw new ForbiddenException({ code: 'PERMISSION_REQUIRED', message: "Only the department's manager or an admin can change who is on this team." });
      }
    }
    const unique = [...new Set(memberIds)];
    if (unique.length) {
      const found = await this.db.select({ id: organizationMembers.id, onTeam: sql<boolean>`exists (select 1 from team_members tm where tm.member_id = ${organizationMembers.id})` })
        .from(organizationMembers).where(and(eq(organizationMembers.organizationId, orgId), inArray(organizationMembers.id, unique)));
      if (found.length !== unique.length) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'One or more people are not members of this organization.' });
      if (!structureRight && found.some((m) => !canSee(m.id, 'memberIds') && m.onTeam)) {
        throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'Some of these people belong to teams outside your departments. Ask an admin to move them.' });
      }
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(teamMembers).where(eq(teamMembers.teamId, teamId));
      if (unique.length) await tx.insert(teamMembers).values(unique.map((memberId) => ({ teamId, memberId })));
    });
    await this.audit.record({ organizationId: orgId, actorId, action: 'team.members_set', entityType: 'team', entityId: teamId, metadata: { count: unique.length } });
  }

  /** Admin only: who manages a department (and so sees its teams, people and projects). */
  async setDepartmentManagers(orgId: string, actorId: string, departmentId: string, memberIds: string[]) {
    await assertInOrg(this.db, departments, departmentId, orgId, 'department');
    const unique = [...new Set(memberIds)];
    if (unique.length) {
      const found = await this.db.select({ id: organizationMembers.id, role: organizationMembers.role }).from(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, orgId), inArray(organizationMembers.id, unique)));
      if (found.length !== unique.length) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'One or more people are not members of this organization.' });
      if (found.some((m) => m.role !== 'MANAGER' && m.role !== 'TEAM_LEAD')) {
        throw new ConflictException({ code: 'ROLE_MISMATCH', message: 'Only managers and team leads can manage a department. Change their role first.' });
      }
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(departmentManagers).where(eq(departmentManagers.departmentId, departmentId));
      if (unique.length) await tx.insert(departmentManagers).values(unique.map((memberId) => ({ departmentId, memberId })));
    });
    await this.audit.record({ organizationId: orgId, actorId, action: 'department.managers_set', entityType: 'department', entityId: departmentId, metadata: { memberIds: unique } });
  }
}

@Controller('organizations/:orgId')
export class StructureController {
  constructor(private readonly s: StructureService) {}

  @Get('departments') @RequireOrgRole('VIEWER')
  async departments(@Param('orgId') orgId: string) { return { data: await this.s.listDepartments(orgId) }; }

  @Post('departments') @RequireOrgRole('MANAGER')
  async createDepartment(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @Body() dto: DepartmentDto) { return { data: await this.s.createDepartment(orgId, u.id, dto) }; }

  @Patch('departments/:id') @RequireOrgRole('MANAGER')
  async updateDepartment(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDepartmentDto) { return { data: await this.s.updateDepartment(orgId, id, dto) }; }

  @Delete('departments/:id') @RequireOrgRole('MANAGER') @HttpCode(204)
  async deleteDepartment(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.s.deleteDepartment(orgId, u.id, id); }

  @Get('teams') @RequireOrgRole('VIEWER')
  async teams(@Param('orgId') orgId: string) { return { data: await this.s.listTeams(orgId) }; }

  @Post('teams') @RequireOrgRole('MANAGER')
  async createTeam(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @Body() dto: TeamDto) { return { data: await this.s.createTeam(orgId, u.id, dto) }; }

  @Patch('teams/:id') @RequireOrgRole('MANAGER')
  async updateTeam(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTeamDto) { return { data: await this.s.updateTeam(orgId, id, dto) }; }

  @Delete('teams/:id') @RequireOrgRole('MANAGER') @HttpCode(204)
  async deleteTeam(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.s.deleteTeam(orgId, u.id, id); }

  @Put('teams/:id/members') @RequireOrgRole('MANAGER') @HttpCode(204)
  async setMembers(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: TeamMembersDto) { await this.s.setTeamMembers(orgId, u.id, id, dto.memberIds); }

  @Put('departments/:id/managers') @RequireOrgRole('ORG_ADMIN') @HttpCode(204)
  async setManagers(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: DepartmentManagersDto) { await this.s.setDepartmentManagers(orgId, u.id, id, dto.memberIds); }
}

@Module({ controllers: [StructureController], providers: [StructureService] })
export class StructureModule {}
