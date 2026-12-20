import { boolean, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const widgets = pgTable('widgets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  published: boolean('published').notNull().default(false)
})

export const ddl = `
CREATE TABLE widgets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  published BOOLEAN NOT NULL DEFAULT false
);
`

export const Widget = defineModel({ schema: { widgets }, table: 'widgets' })
