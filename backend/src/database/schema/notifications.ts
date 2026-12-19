import { date, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizationMembers, organizations } from './identity.js';
import { meetings } from './workspace.js';
import { commitments } from './commitments.js';
import { timestamps } from './types.js';

export const notificationType = pgEnum('notification_type', ['ASSIGNED', 'DUE_SOON', 'OVERDUE', 'UPSTREAM_BLOCKED', 'COMMENT', 'REVIEW_WAITING']);

/**
 * In-app notifications. Each one is derived from a record that already exists (an assignment, a deadline,
 * a comment, a status change, a finished extraction), and `dedupe_key` makes sure it is raised once.
 */
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  type: notificationType('type').notNull(),
  commitmentId: uuid('commitment_id').references(() => commitments.id, { onDelete: 'cascade' }),
  meetingId: uuid('meeting_id').references(() => meetings.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 300 }).notNull(),
  body: text('body').notNull(),
  dedupeKey: varchar('dedupe_key', { length: 200 }).notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  /** When this notification went out by email (instantly or in a daily summary); null if it hasn't. */
  emailedAt: timestamp('emailed_at', { withTimezone: true }),
  createdAt: timestamps.createdAt,
}, (t) => [
  uniqueIndex('notifications_dedupe_uq').on(t.memberId, t.dedupeKey),
  index('notifications_member_idx').on(t.memberId, t.occurredAt),
]);

/** Which kinds of notification a member has turned off, per organization. */
export const notificationPreferences = pgTable('notification_preferences', {
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  type: notificationType('type').notNull(),
  createdAt: timestamps.createdAt,
}, (t) => [primaryKey({ columns: [t.memberId, t.type] })]);

export const emailMode = pgEnum('email_mode', ['OFF', 'INSTANT', 'DAILY']);

/** How a member wants notifications by email in one organization. No row means the default, a daily summary. */
export const memberEmailSettings = pgTable('member_email_settings', {
  memberId: uuid('member_id').primaryKey().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  mode: emailMode('mode').notNull().default('DAILY'),
  lastDigestOn: date('last_digest_on'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Background jobs: a lease so only one API process runs a job at a time, and the outcome of the last run. */
export const jobRuns = pgTable('job_runs', {
  name: varchar('name', { length: 60 }).primaryKey(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
  lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
  lastError: text('last_error'),
  lastResult: jsonb('last_result').$type<Record<string, number>>(),
});
