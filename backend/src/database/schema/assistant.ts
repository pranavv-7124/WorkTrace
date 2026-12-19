import { index, jsonb, pgEnum, pgTable, text, uuid, varchar } from 'drizzle-orm/pg-core';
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
