import { sql } from 'drizzle-orm';
import { date, index, integer, pgEnum, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid, varchar, char } from 'drizzle-orm/pg-core';
import { organizationMembers, organizations, users } from './identity.js';
import { timestamps } from './types.js';

export const projectStatus = pgEnum('project_status', ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED']);
export const meetingStatus = pgEnum('meeting_status', ['DRAFT', 'UPLOADED', 'PROCESSING', 'PROCESSED', 'PROCESSING_FAILED']);
export const documentKind = pgEnum('document_kind', ['TRANSCRIPT_FILE', 'TYPED_NOTES']);

const orgFk = () => uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });

export const departments = pgTable('departments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description'),
  ...timestamps,
}, (t) => [uniqueIndex('departments_org_name_uq').on(t.organizationId, sql`lower(${t.name})`)]);

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description'),
  ...timestamps,
}, (t) => [uniqueIndex('teams_org_name_uq').on(t.organizationId, sql`lower(${t.name})`)]);

export const teamMembers = pgTable('team_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  createdAt: timestamps.createdAt,
}, (t) => [uniqueIndex('team_members_uq').on(t.teamId, t.memberId)]);

/** Managers responsible for a department see its teams, people and projects. */
export const departmentManagers = pgTable('department_managers', {
  id: uuid('id').primaryKey().defaultRandom(),
  departmentId: uuid('department_id').notNull().references(() => departments.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  createdAt: timestamps.createdAt,
}, (t) => [uniqueIndex('department_managers_uq').on(t.departmentId, t.memberId)]);

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  ownerMemberId: uuid('owner_member_id').references(() => organizationMembers.id, { onDelete: 'set null' }),
  name: varchar('name', { length: 160 }).notNull(),
  description: text('description'),
  status: projectStatus('status').notNull().default('ACTIVE'),
  startDate: date('start_date'),
  targetDate: date('target_date'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('projects_org_name_uq').on(t.organizationId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
  index('projects_org_status_idx').on(t.organizationId, t.status),
]);

export const meetings = pgTable('meetings', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  title: varchar('title', { length: 200 }).notNull(),
  meetingDate: timestamp('meeting_date', { withTimezone: true }).notNull(),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  notes: text('notes'),
  status: meetingStatus('status').notNull().default('DRAFT'),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('meetings_org_date_idx').on(t.organizationId, t.meetingDate),
  index('meetings_project_idx').on(t.projectId),
]);

/** A participant may be a member, or only a name as it appears in the transcript. */
export const meetingParticipants = pgTable('meeting_participants', {
  id: uuid('id').primaryKey().defaultRandom(),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').references(() => organizationMembers.id, { onDelete: 'set null' }),
  displayName: varchar('display_name', { length: 120 }).notNull(),
  createdAt: timestamps.createdAt,
}, (t) => [uniqueIndex('meeting_participants_uq').on(t.meetingId, sql`lower(${t.displayName})`)]);

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: orgFk(),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  kind: documentKind('kind').notNull(),
  originalFilename: varchar('original_filename', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: char('sha256', { length: 64 }).notNull(),
  storagePath: varchar('storage_path', { length: 500 }),
  textContent: text('text_content').notNull(),
  charCount: integer('char_count').notNull(),
  lineCount: integer('line_count').notNull(),
  speakers: text('speakers').array().notNull().default(sql`'{}'::text[]`),
  /** Set when the file was a meeting-tool export (Teams, Zoom, Meet, WebVTT, SRT) converted to speaker turns. */
  sourceFormat: varchar('source_format', { length: 20 }),
  uploadedBy: uuid('uploaded_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [
  uniqueIndex('documents_meeting_sha_uq').on(t.meetingId, t.sha256),
  index('documents_org_idx').on(t.organizationId),
]);

/**
 * One row per transcript line, for searching what was said. Filled when a document is added (and backfilled
 * by migration). The full-text column `tsv` and its index are created in SQL (migration 0011).
 */
export const transcriptLines = pgTable('transcript_lines', {
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  lineNumber: integer('line_number').notNull(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  /** Meaning vector from the local embedding model (filled in the background by the AI worker). */
  embedding: real('embedding').array(),
  embeddingNorm: real('embedding_norm'),
  embeddingModel: varchar('embedding_model', { length: 60 }),
}, (t) => [primaryKey({ columns: [t.documentId, t.lineNumber] }), index('transcript_lines_meeting_idx').on(t.meetingId)]);

/**
 * People added to a project on top of team and department access, e.g. a designer from another department.
 * Membership only adds visibility of this project (and lets its team see and assign the person).
 */
export const projectMembers = pgTable('project_members', {
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  addedBy: uuid('added_by').notNull().references(() => users.id),
  createdAt: timestamps.createdAt,
}, (t) => [primaryKey({ columns: [t.projectId, t.memberId] }), index('project_members_member_idx').on(t.memberId)]);
