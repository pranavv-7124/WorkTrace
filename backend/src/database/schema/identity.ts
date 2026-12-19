import { sql } from 'drizzle-orm';
import {
  boolean, check, index, inet, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';
import { citext, timestamps } from './types.js';

export const orgRole = pgEnum('org_role', ['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'VIEWER']);
export const userStatus = pgEnum('user_status', ['ACTIVE', 'DISABLED']);
export const memberStatus = pgEnum('member_status', ['ACTIVE', 'DEACTIVATED']);

/** Extra rights an admin can grant a manager or team lead on top of their role. */
export const MEMBER_PERMISSIONS = ['ORG_WIDE_ACCESS', 'INVITE_EMPLOYEES', 'MANAGE_STRUCTURE'] as const;
export type MemberPermission = (typeof MEMBER_PERMISSIONS)[number];

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 120 }).notNull(),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  status: userStatus('status').notNull().default('ACTIVE'),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex('users_email_uq').on(t.email)]);

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 160 }).notNull(),
  slug: varchar('slug', { length: 80 }).notNull(),
  description: text('description'),
  industry: varchar('industry', { length: 80 }),
  sizeBand: varchar('size_band', { length: 20 }),
  isDemo: boolean('is_demo').notNull().default(false),
  /** Set by the platform owner; members can't open a suspended organization until it is restored. */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  suspendedReason: varchar('suspended_reason', { length: 300 }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  ...timestamps,
}, (t) => [uniqueIndex('organizations_slug_uq').on(t.slug)]);

export const organizationMembers = pgTable('organization_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: orgRole('role').notNull(),
  jobTitle: varchar('job_title', { length: 120 }),
  status: memberStatus('status').notNull().default('ACTIVE'),
  permissions: text('permissions').array().$type<MemberPermission[]>().notNull().default(sql`'{}'::text[]`),
  deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('org_members_org_user_uq').on(t.organizationId, t.userId),
  index('org_members_user_idx').on(t.userId),
]);

export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  email: citext('email').notNull(),
  role: orgRole('role').notNull(),
  displayName: varchar('display_name', { length: 120 }),
  jobTitle: varchar('job_title', { length: 120 }),
  departmentId: uuid('department_id'),
  teamId: uuid('team_id'),
  permissions: text('permissions').array().$type<MemberPermission[]>().notNull().default(sql`'{}'::text[]`),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  invitedBy: uuid('invited_by').notNull().references(() => users.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamps.createdAt,
}, (t) => [
  uniqueIndex('invitations_token_uq').on(t.tokenHash),
  index('invitations_org_idx').on(t.organizationId),
]);

/** Refresh tokens are stored only as SHA-256 hashes. A family groups rotations of one login. */
export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  familyId: uuid('family_id').notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  userAgent: varchar('user_agent', { length: 255 }),
  createdAt: timestamps.createdAt,
}, (t) => [
  uniqueIndex('refresh_tokens_hash_uq').on(t.tokenHash),
  index('refresh_tokens_family_idx').on(t.familyId),
]);

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamps.createdAt,
}, (t) => [uniqueIndex('password_reset_hash_uq').on(t.tokenHash)]);

/** Append-only record of sensitive actions. */
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: varchar('action', { length: 80 }).notNull(),
  entityType: varchar('entity_type', { length: 60 }).notNull(),
  entityId: uuid('entity_id'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  ip: inet('ip'),
  createdAt: timestamps.createdAt,
}, (t) => [
  index('audit_logs_org_created_idx').on(t.organizationId, t.createdAt),
  check('audit_logs_action_nonempty', sql`length(${t.action}) > 0`),
]);
