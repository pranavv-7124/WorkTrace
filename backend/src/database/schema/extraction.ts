import { date, index, integer, jsonb, pgEnum, pgTable, real, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizationMembers, organizations, users } from './identity.js';
import { documents, meetings } from './workspace.js';
import { timestamps } from './types.js';

export const jobStatus = pgEnum('ai_job_status', ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']);
export const extractedType = pgEnum('extracted_item_type', ['COMMITMENT', 'CONDITIONAL_COMMITMENT', 'POTENTIAL_COMMITMENT', 'DECISION', 'BLOCKER', 'DEPENDENCY']);
export const reviewStatus = pgEnum('review_status', ['PENDING', 'CONFIRMED', 'REJECTED', 'AMBIGUOUS', 'MERGED']);

/** Work queue between the API and the Python worker (claimed with FOR UPDATE SKIP LOCKED). */
export const aiProcessingJobs = pgTable('ai_processing_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  status: jobStatus('status').notNull().default('QUEUED'),
  requestedProvider: varchar('requested_provider', { length: 20 }),
  provider: varchar('provider', { length: 20 }),
  model: varchar('model', { length: 80 }),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(2),
  chunksTotal: integer('chunks_total').notNull().default(0),
  chunksDone: integer('chunks_done').notNull().default(0),
  chunksFailed: integer('chunks_failed').notNull().default(0),
  itemsFound: integer('items_found').notNull().default(0),
  itemsDropped: integer('items_dropped').notNull().default(0),
  error: text('error'),
  lockedAt: timestamp('locked_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  ...timestamps,
}, (t) => [
  index('ai_jobs_status_created_idx').on(t.status, t.createdAt),
  index('ai_jobs_meeting_idx').on(t.meetingId),
]);

/** What the AI proposed. Never an organizational record until a person confirms it (phase 5). */
export const extractedItems = pgTable('extracted_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull().references(() => aiProcessingJobs.id, { onDelete: 'cascade' }),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  type: extractedType('type').notNull(),
  description: varchar('description', { length: 500 }).notNull(),
  ownerText: varchar('owner_text', { length: 120 }),
  ownerMemberId: uuid('owner_member_id').references(() => organizationMembers.id, { onDelete: 'set null' }),
  deadlineExpression: varchar('deadline_expression', { length: 120 }),
  deadlineResolved: date('deadline_resolved'),
  deadlineConfidence: real('deadline_confidence'),
  condition: varchar('condition', { length: 300 }),
  dependsOnText: varchar('depends_on_text', { length: 300 }),
  evidenceText: text('evidence_text').notNull(),
  speaker: varchar('speaker', { length: 120 }),
  lineNumber: integer('line_number'),
  charStart: integer('char_start'),
  charEnd: integer('char_end'),
  confidence: real('confidence').notNull(),
  signals: jsonb('signals').$type<Record<string, boolean>>().notNull().default({}),
  explicitFields: text('explicit_fields').array().notNull().default([]),
  reviewStatus: reviewStatus('review_status').notNull().default('PENDING'),
  mergedIntoId: uuid('merged_into_id'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  ...timestamps,
}, (t) => [
  index('extracted_items_job_status_idx').on(t.jobId, t.reviewStatus),
  index('extracted_items_org_status_idx').on(t.organizationId, t.reviewStatus),
  index('extracted_items_meeting_idx').on(t.meetingId),
]);
