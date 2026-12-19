import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../database/database.module.js';
import { organizationMembers } from '../database/schema/index.js';
import { canSee } from './scope.js';

export async function assertMember(db: Database, orgId: string, memberId: string | null | undefined) {
  if (!memberId) return;
  const [m] = await db.select({ id: organizationMembers.id, status: organizationMembers.status }).from(organizationMembers)
    .where(and(eq(organizationMembers.id, memberId), eq(organizationMembers.organizationId, orgId))).limit(1);
  // Managers can only assign people in their own teams and departments; deactivated people can't be given new work.
  if (!m || !canSee(memberId, 'memberIds') || m.status !== 'ACTIVE') throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'That person is not a member of this organization.' });
}

export async function memberIdFor(db: Database, orgId: string, userId: string) {
  const [m] = await db.select({ id: organizationMembers.id }).from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.userId, userId))).limit(1);
  return m?.id ?? null;
}
