import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizationMembers, organizations, users } from './identity.js';
import { documents, meetings, projects } from './workspace.js';
import { extractedItems } from './extraction.js';
import { timestamps } from './types.js';

export const commitmentStatus = pgEnum('commitment_status', ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED', 'REJECTED']);
export const priority = pgEnum('priority', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const verificationState = pgEnum('verification_state', ['CONFIRMED_FROM_AI', 'MANUAL']);
export const evidenceKind = pgEnum('evidence_kind', ['SOURCE_QUOTE', 'LINK', 'NOTE']);
export const decisionStatus = pgEnum('decision_status', ['NOT_STARTED', 'IN_PROGRESS', 'IMPLEMENTED', 'ABANDONED']);
export const reviewAction = pgEnum('review_action', ['CONFIRMED', 'REJECTED', 'MARKED_AMBIGUOUS', 'MERGED', 'REOPENED', 'ACKNOWLEDGED']);

const orgFk = () => uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });

export const commitments = pgTable('commitments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  meetingId: uuid('meeting_id').references(() => meetings.id, { onDelete: 'set null' }),
  sourceItemId: uuid('source_item_id').references(() => extractedItems.id, { onDelete: 'set null' }),
  title: varchar('title', { length: 300 }).notNull(),
  description: text('description'),
  ownerMemberId: uuid('owner_member_id').references(() => organizationMembers.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  deadline: date('deadline'),
  deadlineExpression: varchar('deadline_expression', { length: 120 }),
  deadlineChanges: integer('deadline_changes').notNull().default(0),
  condition: varchar('condition', { length: 300 }),
  priority: priority('priority').notNull().default('MEDIUM'),
  status: commitmentStatus('status').notNull().default('CONFIRMED'),
  verificationState: verificationState('verification_state').notNull(),
  confirmedBy: uuid('confirmed_by').references(() => users.id),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  lastProgressAt: timestamp('last_progress_at', { withTimezone: true }),
  version: integer('version').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('commitments_source_item_uq').on(t.sourceItemId).where(sql`${t.sourceItemId} is not null`),
  index('commitments_org_status_idx').on(t.organizationId, t.status),
  index('commitments_org_owner_deadline_idx').on(t.organizationId, t.ownerMemberId, t.deadline),
  index('commitments_project_idx').on(t.projectId),
]);

export const commitmentStatusHistory = pgTable('commitment_status_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  fromStatus: commitmentStatus('from_status'),
  toStatus: commitmentStatus('to_status').notNull(),
  changedBy: uuid('changed_by').notNull().references(() => users.id),
  reason: text('reason'),
  createdAt: timestamps.createdAt,
}, (t) => [index('commitment_history_idx').on(t.commitmentId, t.createdAt)]);

/** Field-level change log (owner, deadline, priority, title), shown on the commitment timeline. */
export const commitmentChanges = pgTable('commitment_changes', {
  id: uuid('id').primaryKey().defaultRandom(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  field: varchar('field', { length: 40 }).notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  changedBy: uuid('changed_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [index('commitment_changes_idx').on(t.commitmentId, t.createdAt)]);

export const commitmentComments = pgTable('commitment_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: timestamps.createdAt,
}, (t) => [index('commitment_comments_idx').on(t.commitmentId, t.createdAt)]);

export const commitmentEvidence = pgTable('commitment_evidence', {
  id: uuid('id').primaryKey().defaultRandom(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  kind: evidenceKind('kind').notNull(),
  documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
  quote: text('quote'),
  lineNumber: integer('line_number'),
  url: varchar('url', { length: 1000 }),
  note: text('note'),
  addedBy: uuid('added_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [index('commitment_evidence_idx').on(t.commitmentId)]);

export const decisions = pgTable('decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  meetingId: uuid('meeting_id').references(() => meetings.id, { onDelete: 'set null' }),
  sourceItemId: uuid('source_item_id').references(() => extractedItems.id, { onDelete: 'set null' }),
  title: varchar('title', { length: 300 }).notNull(),
  description: text('description'),
  ownerMemberId: uuid('owner_member_id').references(() => organizationMembers.id, { onDelete: 'set null' }),
  decisionDate: date('decision_date').notNull(),
  implementationStatus: decisionStatus('implementation_status').notNull().default('NOT_STARTED'),
  evidenceText: text('evidence_text'),
  documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
  lineNumber: integer('line_number'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('decisions_source_item_uq').on(t.sourceItemId).where(sql`${t.sourceItemId} is not null`),
  index('decisions_org_idx').on(t.organizationId, t.decisionDate),
]);

/** Every review decision on an AI suggestion, including what the reviewer changed. */
export const reviewActions = pgTable('review_actions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  itemId: uuid('item_id').notNull().references(() => extractedItems.id, { onDelete: 'cascade' }),
  action: reviewAction('action').notNull(),
  actorId: uuid('actor_id').notNull().references(() => users.id),
  changes: jsonb('changes').$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
  note: text('note'),
  createdAt: timestamps.createdAt,
}, (t) => [index('review_actions_item_idx').on(t.itemId, t.createdAt)]);
