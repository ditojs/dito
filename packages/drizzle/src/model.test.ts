import { sql } from 'drizzle-orm'
import {
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import {
  integer as sqliteInteger,
  sqliteTable
} from 'drizzle-orm/sqlite-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application } from '@ditojs/app'
import { convertSchema } from '@ditojs/schema'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import { serializeRow } from './serialize.ts'

describe('defineModel primary keys', () => {
  it('accepts a table-level named primary key', () => {
    const authors = pgTable(
      'authors',
      {
        id: serial('id').notNull(),
        name: text('name').notNull()
      },
      table => [primaryKey({ columns: [table.id], name: 'authors_pkey' })]
    )
    const Author = defineModel({ schema: { authors }, table: 'authors' })
    expect(Author.idColumn).toBe('id')
  })

  it('matches a table-level primary key with a different SQL column name', () => {
    const catalogues = pgTable(
      'catalogues',
      {
        catalogueId: serial('catalogue_id').notNull(),
        title: text('title').notNull()
      },
      table => [
        primaryKey({ columns: [table.catalogueId], name: 'catalogues_pkey' })
      ]
    )
    const Catalogue = defineModel({
      schema: { catalogues },
      table: 'catalogues'
    })
    expect(Catalogue.idColumn).toBe('catalogueId')
  })

  it('rejects a table with a composite primary key', () => {
    const bookAuthors = pgTable(
      'book_authors',
      {
        bookId: integer('book_id').notNull(),
        authorId: integer('author_id').notNull()
      },
      table => [
        primaryKey({
          columns: [table.bookId, table.authorId],
          name: 'book_authors_pkey'
        })
      ]
    )
    expect(() =>
      defineModel({ schema: { bookAuthors }, table: 'bookAuthors' })
    ).toThrow(
      `Models need one primary key column, unlike the table 'bookAuthors'.`
    )
  })

  it('rejects a table with no primary key', () => {
    const notes = pgTable('notes', {
      body: text('body').notNull()
    })
    expect(() => defineModel({ schema: { notes }, table: 'notes' })).toThrow(
      `Models need one primary key column, unlike the table 'notes'.`
    )
  })
})

describe('defineModel databases', () => {
  it('refuses tables of unsupported databases', () => {
    const schema = {
      notes: sqliteTable('notes', { id: sqliteInteger().primaryKey() })
    }
    expect(() => defineModel({ schema, table: 'notes' })).toThrow(
      `Unsupported table 'notes': only tables of PostgreSQL.`
    )
  })
})

describe('defineModel property keywords', () => {
  const articles = pgTable('articles', {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    secret: text('secret'),
    publishedOn: timestamp('published_on', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    revision: integer('revision').notNull()
  })
  const schema = { articles }

  it('reads version, hidden, and date keywords from properties', () => {
    const Article = defineModel({
      schema,
      table: 'articles',
      properties: {
        secret: { hidden: true },
        publishedOn: { type: 'date' },
        updatedAt: { version: true },
        secretUpper: {
          sql: t => sql<string>`upper(${t.secret})`,
          hidden: true
        },
        secretSummary: {
          depends: ['secret'],
          get: row => `secret:${row.secret}`,
          hidden: true
        }
      }
    })
    expect(Article.versionProperty).toBe('updatedAt')
    expect(Article.hidden).toStrictEqual([
      'secret',
      'secretUpper',
      'secretSummary'
    ])
    expect(Article.dates).toStrictEqual(['publishedOn'])
    // The column schemas convert to Zod without unknown-keyword errors:
    expect(() =>
      convertSchema({ type: 'object', properties: Article.columnSchemas })
    ).not.toThrow()
  })

  it('strips hidden computed properties and formats plain dates on serialization', () => {
    const Article = defineModel({
      schema,
      table: 'articles',
      properties: {
        secret: { hidden: true },
        publishedOn: { type: 'date' },
        secretUpper: {
          sql: t => sql<string>`upper(${t.secret})`,
          hidden: true
        },
        secretSummary: {
          depends: ['secret'],
          get: row => `secret:${row.secret}`,
          hidden: true
        }
      }
    })
    const app = new Application({ config: { log: false } })
    const row = serializeRow(app, Article, {
      id: 1,
      title: 'Hello',
      secret: 'shh',
      secretUpper: 'SHH',
      secretSummary: 'secret:shh',
      publishedOn: new Date('2026-12-20T15:30:00.000Z'),
      updatedAt: new Date('2026-12-20T15:30:00.000Z')
    })
    expect(row).toStrictEqual({
      id: 1,
      title: 'Hello',
      publishedOn: '2026-12-20',
      updatedAt: new Date('2026-12-20T15:30:00.000Z')
    })
  })

  it('rejects version on computed properties', () => {
    expect(() =>
      defineModel({
        schema,
        table: 'articles',
        properties: {
          computedVersion: {
            sql: (t: typeof articles) => sql<number>`${t.revision}`,
            version: true
          } as any
        }
      })
    ).toThrow(
      `The property 'computedVersion' of the model of the table 'articles' ` +
      `cannot be the version: computed properties aren't stored.`
    )
  })
})

describe('defineModelController adapter lookup', () => {
  const articles = pgTable('articles', {
    id: serial('id').primaryKey(),
    title: text('title').notNull()
  })
  const comments = pgTable('comments', {
    id: serial('id').primaryKey(),
    articleId: integer('article_id')
      .notNull()
      .references(() => articles.id),
    body: text('body').notNull()
  })
  const schema = { articles, comments }

  it('attaches the adapter on registration and updates it on re-registration', async () => {
    const client = await PGlite.create()
    try {
      const Article = defineModel({ schema, table: 'articles' })
      const first = createDrizzleAdapter({
        models: { Article },
        database: relations => drizzle({ client, relations })
      })
      expect(Article.adapter).toBe(first)

      const second = createDrizzleAdapter({
        models: { Article },
        database: relations => drizzle({ client, relations })
      })
      expect(Article.adapter).toBe(second)
    } finally {
      await client.close()
    }
  })

  it('allows defining a plain controller before registering the model', async () => {
    const Article = defineModel({ schema, table: 'articles' })
    const controller = defineModelController({
      model: Article,
      path: 'articles',
      authorize: true,
      actions: { get: true, post: true }
    })

    const client = await PGlite.create()
    try {
      await client.exec(
        'CREATE TABLE articles (id SERIAL PRIMARY KEY, title TEXT NOT NULL)'
      )
      const adapter = createDrizzleAdapter({
        models: { Article },
        database: relations => drizzle({ client, relations })
      })
      const app = new Application({
        config: { log: false },
        adapters: { main: adapter }
      })
      await app.setup()
      const hono = createHono({ csrf: false })
      hono.route('/api', createApi({ controllers: [controller] }))

      const created = await hono.request('/api/articles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'First' })
      })
      expect(created.status).toBe(201)
      expect(await created.json()).toStrictEqual({ id: 1, title: 'First' })

      const listed = await hono.request('/api/articles')
      expect(listed.status).toBe(200)
      expect(await listed.json()).toStrictEqual([{ id: 1, title: 'First' }])
    } finally {
      await client.close()
    }
  })

  it('refuses uploads on a controller before the model has an adapter', () => {
    const Article = defineModel({
      schema,
      table: 'articles',
      assets: { cover: { storage: 'media' } }
    })
    expect(() =>
      defineModelController({
        model: Article,
        path: 'articles',
        authorize: true,
        uploads: true,
        actions: { get: true }
      })
    ).toThrow(
      `Unable to define the uploads of 'articles' before it is registered ` +
      'with an adapter.'
    )
  })

  it('refuses relations on a controller before the model has an adapter', () => {
    const Article = defineModel({
      schema,
      table: 'articles',
      relations: r => ({
        comments: r.many.comments({
          from: r.articles.id,
          to: r.comments.articleId
        })
      })
    })
    expect(() =>
      defineModelController({
        model: Article,
        path: 'articles',
        authorize: true,
        actions: { 'get :id': true },
        relations: {
          comments: { actions: { get: true } }
        }
      })
    ).toThrow(
      `Unable to define the relations of 'articles' before it is registered ` +
      'with an adapter.'
    )
  })
})
