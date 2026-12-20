import { pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const widgets = pgTable('widgets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email')
})

export const ddl = `
CREATE TABLE widgets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT
);
`

export const Widget = defineModel({
  schema: { widgets },
  table: 'widgets',
  properties: {
    name: { minLength: 3 },
    email: { format: 'email' }
  }
})
