import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { DB, type Database } from '../../database/database.module.js';
import { organizationMembers, organizations } from '../../database/schema/index.js';
import { REQUIRED_ROLE } from './decorators.js';
import { computeScope, requestContext } from '../scope.js';
import { hasRole, type OrgRole } from './roles.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tenant isolation at the door: for routes with :orgId, the caller must be a member.
 * Non-members get 404 (the organization's existence is not revealed); members
 * below the required role get 403. The membership is attached as req.org.
 */
@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, @Inject(DB) private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<OrgRole | undefined>(REQUIRED_ROLE, [ctx.getHandler(), ctx.getClass()]);
    if (!required) return true;
    const req = ctx.switchToHttp().getRequest();
    const orgId: string | undefined = req.params?.orgId;
    const notFound = new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    if (!orgId || !UUID.test(orgId) || !req.user) throw notFound;

    const [m] = await this.db
      .select({ id: organizationMembers.id, role: organizationMembers.role, status: organizationMembers.status, permissions: organizationMembers.permissions, suspendedAt: organizations.suspendedAt })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, req.user.id)))
      .limit(1);
    if (!m) throw notFound;
    if (m.suspendedAt) throw new ForbiddenException({ code: 'ORG_SUSPENDED', message: 'This organization is suspended. Contact the people who run your WorkTrace to restore it.' });
    if (m.status !== 'ACTIVE') throw new ForbiddenException({ code: 'MEMBERSHIP_DEACTIVATED', message: 'Your access to this organization has been deactivated. Contact your administrator.' });
    if (!hasRole(m.role, required)) {
      throw new ForbiddenException({ code: 'ROLE_REQUIRED', message: `This action needs the ${required.replace('_', ' ').toLowerCase()} role or higher.` });
    }
    const scope = await computeScope(this.db, orgId, m.id, m.role, m.permissions);
    req.org = { organizationId: orgId, role: m.role, memberId: m.id, permissions: m.permissions, scope };
    const store = requestContext.getStore();
    if (store) store.org = req.org;
    return true;
  }
}
