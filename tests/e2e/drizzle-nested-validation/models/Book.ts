import { jsonb, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { defineModel } from '@ditojs/drizzle'
import type {
  Chapter,
  Volume
} from '../../nested-validation/models/Book.js'

export const books = pgTable('books', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  subtitle: text('subtitle'),
  edition: text('edition'),
  publisher: text('publisher'),
  meta: jsonb('meta').$type<{ note?: string }>(),
  credits: jsonb('credits').$type<{ editor?: string | null }>(),
  tags: jsonb('tags').$type<{ name: string }[]>().notNull().default([]),
  chapters: jsonb('chapters').$type<Chapter[]>().notNull().default([]),
  volumes: jsonb('volumes').$type<Volume[]>().notNull().default([])
})

export const ddl = `
CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  edition TEXT,
  publisher TEXT,
  meta JSONB,
  credits JSONB,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  volumes JSONB NOT NULL DEFAULT '[]'::jsonb
);
`

export type Book = typeof books.$inferSelect

// Titles must start with an uppercase letter. Only the server knows this rule,
// so the admin learns about violations through the server's errors.
const title = { type: 'string', pattern: '^[A-Z]', nullable: true } as const

export const Book = defineModel({
  schema: { books },
  table: 'books',
  properties: {
    title: { pattern: '^[A-Z]' },
    subtitle: { pattern: '^[A-Z]' },
    meta: { type: 'object', properties: { note: title } },
    credits: {
      type: 'object',
      properties: { editor: { type: 'string', nullable: true } }
    },
    tags: {
      type: 'array',
      items: { type: 'object', properties: { name: title } }
    },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title,
          summary: { type: 'string', nullable: true },
          sections: {
            type: 'array',
            nullable: true,
            items: { type: 'object', properties: { title } }
          }
        }
      }
    },
    volumes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title,
          note: { type: 'string', nullable: true },
          parts: {
            type: 'array',
            nullable: true,
            items: { type: 'object', properties: { title } }
          }
        }
      }
    }
  }
})
