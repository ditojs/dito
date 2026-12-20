import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const widgets = pgTable('widgets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

export const ddl = `
CREATE TABLE widgets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
`

export type Widget = typeof widgets.$inferSelect

export const Widget = defineModel({ schema: { widgets }, table: 'widgets' })
