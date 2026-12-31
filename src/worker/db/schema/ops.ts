import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actorUserId: text('actor_user_id'),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    details: text('details').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_audit_created').on(table.createdAt)],
);

export const usageCounters = sqliteTable(
  'usage_counters',
  {
    day: text('day').notNull(), // YYYY-MM-DD UTC or 'global'
    counter: text('counter').notNull(),
    value: integer('value').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.counter] })],
);

export const storedFiles = sqliteTable(
  'stored_files',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(), // flyer | receipt
    sizeBytes: integer('size_bytes').notNull(),
    contentType: text('content_type').notNull(),
    deleteAfter: integer('delete_after'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_files_delete_after').on(table.deleteAfter)],
);