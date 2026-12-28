import { jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Settings the administrator changes without a new deploy. */
export const appSetting = pgTable('app_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
