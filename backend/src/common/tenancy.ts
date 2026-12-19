import { NotFoundException } from '@nestjs/common';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database } from '../database/database.module.js';

type OrgTable = PgTable & { id: PgColumn; organizationId: PgColumn; deletedAt?: PgColumn };

/**
 * Every id that arrives in a request body or URL is checked against the caller's
 * organization before use, so ids from another tenant behave exactly like ids that don't exist.
 */
export async function assertInOrg(db: Database, table: OrgTable, id: string | null | undefined, orgId: string, what: string) {
  if (!id) return;
  const conds: SQL[] = [eq(table.id, id), eq(table.organizationId, orgId)];
  if (table.deletedAt) conds.push(isNull(table.deletedAt));
  const rows = await db.select({ id: table.id }).from(table as PgTable).where(and(...conds)).limit(1);
  if (!rows.length) throw new NotFoundException({ code: `${what.toUpperCase().replace(/ /g, '_')}_NOT_FOUND`, message: `That ${what} doesn't exist in this organization.` });
}

export const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};
