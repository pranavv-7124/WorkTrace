import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Database } from '../database/database.module.js';
import type { MemberPermission } from '../database/schema/index.js';
import type { OrgRole } from './security/roles.js';

/**
 * What a member may see inside their organization. Admins and members with ORG_WIDE_ACCESS see everything
 * (`all`). Everyone else sees:
 *  - departments they manage, and the teams in them;
 *  - teams they belong to;
 *  - projects attached to those teams or departments, projects they own, and projects where they own work;
 *  - the people in those teams and departments.
 * Computed on the server for every request; nothing the client sends can widen it.
 */
export interface Scope {
  all: boolean;
  departmentIds: string[]; // departments visible (managed, or holding one of my teams)
  managedDepartmentIds: string[];
  teamIds: string[];
  myTeamIds: string[];
  projectIds: string[];
  memberIds: string[];
}

export interface ScopedOrg {
  organizationId: string; role: OrgRole; memberId: string; permissions: MemberPermission[]; scope: Scope;
}

/** Per-request storage, opened by middleware for every request and filled in by the org guard. */
export const requestContext = new AsyncLocalStorage<{ org?: ScopedOrg }>();

export function currentOrg(): ScopedOrg | undefined { return requestContext.getStore()?.org; }

/** The current request's scope; undefined means unrestricted (admin, org-wide, or an internal call such as the demo builder). */
function restricted(): Scope | undefined {
  const s = currentOrg()?.scope;
  return s && !s.all ? s : undefined;
}

export const isRestricted = () => !!restricted();
export const hasPermission = (p: MemberPermission) => {
  const o = currentOrg();
  return !o || o.role === 'ORG_ADMIN' || o.permissions.includes(p);
};

type Kind = 'projectIds' | 'teamIds' | 'departmentIds' | 'memberIds';

/** Drizzle condition limiting `col` to visible ids; undefined when unrestricted. */
export function scoped(col: AnyColumn, kind: Kind = 'projectIds'): SQL | undefined {
  const s = restricted();
  if (!s) return undefined;
  return s[kind].length ? inArray(col, s[kind]) : sql`false`;
}

/** Raw-SQL fragment `and <expr> in (...)`, or nothing when unrestricted. */
export function scopedSql(expr: SQL, kind: Kind = 'projectIds'): SQL {
  const s = restricted();
  if (!s) return sql``;
  if (!s[kind].length) return sql` and false`;
  return sql` and ${expr} in (${sql.join(s[kind].map((id) => sql`${id}::uuid`), sql`, `)})`;
}

/** Boolean SQL expression: is `expr` (a project id, etc.) visible? */
export function visibleSql(expr: SQL, kind: Kind = 'projectIds'): SQL {
  const s = restricted();
  if (!s) return sql`true`;
  if (!s[kind].length) return sql`false`;
  return sql`(${expr} in (${sql.join(s[kind].map((id) => sql`${id}::uuid`), sql`, `)}))`;
}

export function canSee(id: string | null | undefined, kind: Kind = 'projectIds') {
  const s = restricted();
  return !s || (!!id && s[kind].includes(id));
}

/** Throws the same 404 as a missing record, so out-of-scope records can't be told apart from absent ones. */
export function assertVisible(id: string | null | undefined, what = 'Record', kind: Kind = 'projectIds') {
  if (!canSee(id, kind)) throw new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found.` });
}

export async function computeScope(db: Database, orgId: string, memberId: string, role: OrgRole, permissions: MemberPermission[]): Promise<Scope> {
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const q = async (s: SQL) => ids((await db.execute(s)).rows as { id: string }[]);
  if (role === 'ORG_ADMIN' || permissions.includes('ORG_WIDE_ACCESS')) {
    return { all: true, departmentIds: [], managedDepartmentIds: [], teamIds: [], myTeamIds: [], projectIds: [], memberIds: [] };
  }
  const managedDepartmentIds = await q(sql`select dm.department_id as id from department_managers dm join departments d on d.id = dm.department_id where dm.member_id = ${memberId} and d.organization_id = ${orgId}`);
  const myTeamIds = await q(sql`select tm.team_id as id from team_members tm join teams t on t.id = tm.team_id where tm.member_id = ${memberId} and t.organization_id = ${orgId}`);
  const list = (a: string[]) => (a.length ? sql.join(a.map((x) => sql`${x}::uuid`), sql`, `) : sql`null`);
  const teamIds = await q(sql`select id from teams where organization_id = ${orgId} and (department_id in (${list(managedDepartmentIds)}) or id in (${list(myTeamIds)}))`);
  const departmentIds = [...new Set([...managedDepartmentIds, ...await q(sql`select distinct department_id as id from teams where id in (${list(teamIds)}) and department_id is not null`)])];
  const projectIds = await q(sql`
    select p.id from projects p where p.organization_id = ${orgId} and p.deleted_at is null and (
      p.team_id in (${list(teamIds)})
      or p.department_id in (${list(managedDepartmentIds)})
      or (p.team_id is null and p.department_id in (${list(departmentIds)}))
      or p.owner_member_id = ${memberId}
      or exists (select 1 from commitments c where c.project_id = p.id and c.owner_member_id = ${memberId} and c.deleted_at is null)
      or exists (select 1 from project_members pm where pm.project_id = p.id and pm.member_id = ${memberId}))`);
  // People: my teams and departments, plus everyone added to a project I can see (so collaborators can be named and assigned).
  const memberIds = await q(sql`
    select ${memberId}::uuid as id
    union select tm.member_id from team_members tm where tm.team_id in (${list(teamIds)})
    union select dm.member_id from department_managers dm where dm.department_id in (${list(departmentIds)})
    union select pm.member_id from project_members pm where pm.project_id in (${list(projectIds)})`);
  return { all: false, departmentIds, managedDepartmentIds, teamIds, myTeamIds, projectIds, memberIds };
}

/** A record created in this request (e.g. a manager's new project) becomes visible for the rest of it. */
export function admitToScope(id: string, kind: Kind = 'projectIds') {
  const s = restricted();
  if (s && !s[kind].includes(id)) s[kind].push(id);
}

/** Restricted managers may only place work in departments they manage or teams they can see. */
export function assertPlacement(departmentId: string | null | undefined, teamId: string | null | undefined) {
  const s = restricted();
  if (!s) return;
  const ok = (teamId && s.teamIds.includes(teamId)) || (!teamId && departmentId && s.managedDepartmentIds.includes(departmentId));
  if (!ok) throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'Choose one of your own departments or teams for this project.' });
}
