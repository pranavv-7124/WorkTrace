import { customType, timestamp } from 'drizzle-orm/pg-core';

/** Case-insensitive text (PostgreSQL citext extension), used for emails. */
export const citext = customType<{ data: string }>({ dataType: () => 'citext' });

export const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
};
