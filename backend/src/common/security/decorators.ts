import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { OrgRole } from './roles.js';
import type { Scope } from '../scope.js';
import type { MemberPermission } from '../../database/schema/index.js';

export const IS_PUBLIC = 'wt:isPublic';
export const REQUIRED_ROLE = 'wt:requiredRole';

/** Route needs no sign-in. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route is scoped to the organization in `:orgId`; caller must be a member with at least this role. */
export const RequireOrgRole = (role: OrgRole) => SetMetadata(REQUIRED_ROLE, role);

export interface AuthUser { id: string; email: string; isSuperAdmin: boolean }
export interface OrgContext { organizationId: string; role: OrgRole; memberId: string; permissions?: MemberPermission[]; scope?: Scope }

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser =>
  ctx.switchToHttp().getRequest().user);

export const CurrentOrg = createParamDecorator((_: unknown, ctx: ExecutionContext): OrgContext =>
  ctx.switchToHttp().getRequest().org);
