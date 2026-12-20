import { jsonb, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'

export interface Track {
  title: string
  length?: string | null
}

export interface Credit {
  name: string
  role?: string | null
}

export const albums = pgTable('albums', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  tracks: jsonb('tracks').$type<Track[]>(),
  credits: jsonb('credits').$type<Credit[]>()
})

export const ddl = `
CREATE TABLE albums (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  tracks JSONB,
  credits JSONB
);
`

export type Album = typeof albums.$inferSelect

export const Album = defineModel({ schema: { albums }, table: 'albums' })
