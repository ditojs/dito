import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { fetchRecord, type Shape } from '@ditojs/drizzle'
import { defineRevisionedModel, defineTimedModel } from './helpers.ts'
import { renameBook } from './functions.ts'
import * as schema from './schema.ts'

const wideShape: Shape = { properties: { id: true } }
const exactShape = { properties: { id: true } } satisfies Shape

export const Book = defineTimedModel({
  schema,
  table: 'books',
  relations: r => ({
    editions: r.many.editions({ from: r.books.id, to: r.editions.bookId }),
    genres: r.many.genres({
      from: r.books.id.through(r.bookGenres.bookId),
      to: r.genres.id.through(r.bookGenres.genreId)
    })
  }),
  assets: {
    cover: { storage: 'covers', extensions: ['jpg', 'png'] },
    sample: { storage: 'samples', extensions: 'pdf, epub' }
  },
  properties: {
    secret: { hidden: true },
    isNew: { sql: table => sql<boolean>`${table.createdAt} > now()` },
    label: { depends: ['name'], get: row => `${row.name}!` }
  },
  shapes: {
    back: {
      properties: { id: true, name: true, isNew: true, label: true },
      with: { editions: 'back' }
    },
    tiny: { properties: { id: true } },
    lazy: () => ({ with: { editions: 'back' as const } }),
    wide: { with: { editions: wideShape } },
    exact: { with: { editions: exactShape } }
  },
  hooks: {
    // Models can load records of each other, and of themselves:
    async 'after:insert'({ tx }) {
      const edition = await fetchRecord(Edition, 1, 'full', { database: tx })
      edition.book.label.trim()
      renameBook(await fetchRecord(Book, 1, 'back', { database: tx }))
    }
  }
})

export const Edition = defineTimedModel({
  schema,
  table: 'editions',
  relations: r => ({
    book: r.one.books({
      from: r.editions.bookId,
      to: r.books.id,
      optional: false
    })
  }),
  shapes: {
    back: { properties: { id: true, isSold: true } },
    full: { properties: { id: true }, with: { book: 'back' } }
  }
})

export const Article = defineRevisionedModel({
  schema,
  table: 'articles',
  relations: r => ({
    book: r.one.books({ from: r.articles.bookId, to: r.books.id })
  }),
  properties: {
    slug: { depends: ['title'], get: row => row.title.toLowerCase() }
  },
  shapes: {
    back: {
      properties: { id: true, isLatest: true, slug: true },
      with: { previous: 'tiny', revisions: 'tiny', book: 'tiny' }
    },
    tiny: { properties: { id: true } }
  }
})

export const Genre = defineTimedModel({ schema, table: 'genres' })

export const models = { Book, Edition, Article, Genre }

declare module '@ditojs/drizzle' {
  interface Register {
    models: typeof models
    database: NodePgDatabase
  }
}
