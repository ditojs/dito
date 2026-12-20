import {
  integer,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export const widgets = pgTable('widgets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  size: text('size'),
  shape: text('shape'),
  color: text('color'),
  paint: text('paint'),
  codes: text('codes').array(),
  serial: text('serial'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

export const tags = pgTable('tags', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

export const widgetTags = pgTable('widget_tags', {
  id: serial('id').primaryKey(),
  widgetId: integer('widget_id').references(() => widgets.id),
  tagId: integer('tag_id').references(() => tags.id)
})

// The links go with the widgets and tags, as the scenario deletes only these:
export const ddl = `
CREATE TABLE widgets (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  size TEXT,
  shape TEXT,
  color TEXT,
  paint TEXT,
  codes TEXT[],
  serial TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE tags (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE widget_tags (
  id SERIAL PRIMARY KEY,
  widget_id INTEGER REFERENCES widgets(id) ON DELETE CASCADE,
  tag_id INTEGER REFERENCES tags(id) ON DELETE CASCADE
);
`

const schema = { widgets, tags, widgetTags }

export const Widget = defineModel({
  schema,
  table: 'widgets',
  // Unlike the Objection scenario, saves of widgets that changed since they
  // were loaded fail, by the time of their last change:
  timestamps: true,
  properties: {
    updatedAt: { version: true }
  },
  relations: r => ({
    tags: r.many.tags({
      from: r.widgets.id.through(r.widgetTags.widgetId),
      to: r.tags.id.through(r.widgetTags.tagId)
    })
  })
})

export const Tag = defineModel({ schema, table: 'tags' })
