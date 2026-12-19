import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { commitments } from './commitments.js';
import { organizationMembers, organizations } from './identity.js';
import { timestamps } from './types.js';

export const assistantRole = pgEnum('assistant_role', ['user', 'assistant']);

/** A chat with the assistant. Private to one member of one organization. */
export const assistantConversations = pgTable('assistant_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 120 }).notNull(),
  ...timestamps,
}, (t) => [index('assistant_conversations_member_idx').on(t.memberId, t.updatedAt)]);

export interface AssistantReference { type: 'commitment' | 'project' | 'decision' | 'meeting' | 'page'; id?: string; title: string; url: string }

export const assistantMessages = pgTable('assistant_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => assistantConversations.id, { onDelete: 'cascade' }),
  role: assistantRole('role').notNull(),
  content: text('content').notNull(),
  references: jsonb('references').$type<AssistantReference[]>().notNull().default([]),
  // What was looked up (intent names) and how the text was produced; never the retrieved records themselves.
  intents: text('intents').array().notNull().default([]),
  composer: varchar('composer', { length: 40 }),
  createdAt: timestamps.createdAt,
}, (t) => [index('assistant_messages_conversation_idx').on(t.conversationId, t.createdAt)]);

export const assistantActionStatus = pgEnum('assistant_action_status', ['PROPOSED', 'EXECUTED', 'CANCELLED', 'EXPIRED', 'FAILED']);

export interface AssistantActionPayload { to?: string; reason?: string; deadline?: string | null; fromDeadline?: string | null; fromStatus?: string; body?: string }

/**
 * A change the assistant proposed. Nothing happens until the same member confirms it; it then runs through
 * the normal commitment service (and its permission checks). Proposals expire after a few minutes.
 */
export const assistantActions = pgTable('assistant_actions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => organizationMembers.id, { onDelete: 'cascade' }),
  conversationId: uuid('conversation_id').notNull().references(() => assistantConversations.id, { onDelete: 'cascade' }),
  messageId: uuid('message_id').references(() => assistantMessages.id, { onDelete: 'set null' }),
  type: varchar('type', { length: 20 }).notNull(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id, { onDelete: 'cascade' }),
  /** The commitment's version when proposed: a change made in between cancels the proposal. */
  commitmentVersion: integer('commitment_version').notNull(),
  payload: jsonb('payload').$type<AssistantActionPayload>().notNull(),
  summary: text('summary').notNull(),
  status: assistantActionStatus('status').notNull().default('PROPOSED'),
  result: text('result'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamps.createdAt,
}, (t) => [index('assistant_actions_member_idx').on(t.memberId, t.createdAt), index('assistant_actions_message_idx').on(t.messageId)]);
