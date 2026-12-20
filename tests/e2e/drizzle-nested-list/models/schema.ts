import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const widgets = pgTable('widgets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  revision: integer('revision').notNull().default(0)
})

export const items = pgTable('items', {
  id: serial('id').primaryKey(),
  // Set by the graph save from the parent relation.
  widgetId: integer('widget_id').references(() => widgets.id),
  label: text('label').notNull(),
  order: integer('order')
})

export const ddl = `
CREATE TABLE widgets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE items (
  id SERIAL PRIMARY KEY,
  widget_id INTEGER REFERENCES widgets(id),
  label TEXT NOT NULL,
  "order" INTEGER
);
CREATE INDEX ON items (widget_id);
`

const schema = { widgets, items }

export const Widget = defineModel({
  schema,
  table: 'widgets',
  // Saves of widgets that changed since they were loaded fail:
  properties: {
    revision: { version: true }
  },
  relations: r => ({
    items: r.many.items({
      from: r.widgets.id,
      to: r.items.widgetId
    })
  }),
  ownedRelations: ['items']
})

export const Item = defineModel({ schema, table: 'items' })
