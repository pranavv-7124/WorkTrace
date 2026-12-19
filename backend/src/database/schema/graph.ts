import { sql } from 'drizzle-orm';
import { check, index, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organizations, users } from './identity.js';
import { commitments, decisions } from './commitments.js';
import { timestamps } from './types.js';

export const dependencyType = pgEnum('dependency_type', ['DEPENDS_ON', 'RELATED_TO']);

/**
 * "from" depends on "to": the "to" commitment has to be done before "from" can finish.
 * Only people create rows here (directly, or by accepting a suggestion), so every edge is confirmed;
 * suggestions are computed on the fly and shown separately until accepted.
 */
export const commitmentDependencies = pgTable('commitment_dependencies', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  fromCommitmentId: uuid('from_commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  toCommitmentId: uuid('to_commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  type: dependencyType('type').notNull().default('DEPENDS_ON'),
  note: text('note'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [
  uniqueIndex('commitment_dependencies_uq').on(t.fromCommitmentId, t.toCommitmentId, t.type),
  index('commitment_dependencies_to_idx').on(t.toCommitmentId),
  index('commitment_dependencies_org_idx').on(t.organizationId),
  check('commitment_dependencies_no_self', sql`${t.fromCommitmentId} <> ${t.toCommitmentId}`),
]);

/** Commitments that carry out a decision (decision-to-execution tracking). */
export const decisionCommitments = pgTable('decision_commitments', {
  id: uuid('id').primaryKey().defaultRandom(),
  decisionId: uuid('decision_id').notNull().references(() => decisions.id, { onDelete: 'cascade' }),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [uniqueIndex('decision_commitments_uq').on(t.decisionId, t.commitmentId)]);
