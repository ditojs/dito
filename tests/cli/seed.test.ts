import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  integer,
  pgSchema,
  pgTable,
  primaryKey,
  serial,
  text
} from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application } from '@ditojs/app'
import {
  Model,
  UserMixin,
  createObjectionAdapter
} from '@ditojs/objection'
import { createDrizzleAdapter, defineModel } from '@ditojs/drizzle'
import { seed } from '../../packages/app/src/cli/db/seed.ts'
import { listAssetConfig } from '../../packages/app/src/cli/db/listAssetConfig.ts'
import { createPGliteKnex } from '../utils/pglite-knex.ts'

describe('unified CLI seeding and commands with Objection and Drizzle', () => {
  it('seeds Objection and Drizzle models together, preserving explicit ids, #id/#ref graphs, pgSchema, and sequence sync', async () => {
    const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-seed-both-'))
    await fs.mkdir(path.join(basePath, 'seeds'))

    // Objection adapter with Member (UserMixin) + Note:
    class Member extends UserMixin(Model) {
      static properties = {
        username: { type: 'string', required: true }
      }
    }
    class Note extends Model {
      static properties = { text: { type: 'string' } }
    }
    const objection = createObjectionAdapter({
      knex: createPGliteKnex(),
      models: { Member, Note },
      deleteExpiredRecordsEvery: false
    })

    // Drizzle adapter with Author, Book, Edition, Genre (M2M), CatalogItem
    // (pgSchema):
    const authorsTable = pgTable('authors', {
      id: serial('id').primaryKey(),
      name: text('name').notNull()
    })
    const booksTable = pgTable('books', {
      id: serial('id').primaryKey(),
      title: text('title').notNull(),
      authorId: integer('author_id').references(() => authorsTable.id, {
        onDelete: 'cascade'
      })
    })
    const editionsTable = pgTable('editions', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      bookId: integer('book_id')
        .notNull()
        .references(() => booksTable.id, { onDelete: 'cascade' })
    })
    const genresTable = pgTable('genres', {
      id: serial('id').primaryKey(),
      name: text('name').notNull()
    })
    const booksGenresTable = pgTable(
      'books_genres',
      {
        bookId: integer('book_id')
          .notNull()
          .references(() => booksTable.id, { onDelete: 'cascade' }),
        genreId: integer('genre_id')
          .notNull()
          .references(() => genresTable.id, { onDelete: 'cascade' })
      },
      table => [primaryKey({ columns: [table.bookId, table.genreId] })]
    )
    const catalogSchema = pgSchema('catalog')
    const catalogItemsTable = catalogSchema.table('items', {
      id: serial('id').primaryKey(),
      name: text('name').notNull()
    })
    const settingsTable = pgTable('settings', {
      key: text('key').primaryKey(),
      value: text('value').notNull()
    })
    const schema = {
      authorsTable,
      booksTable,
      editionsTable,
      genresTable,
      booksGenresTable,
      catalogItemsTable,
      settingsTable
    }
    const Author = defineModel({
      schema,
      table: 'authorsTable',
      relations: r => ({ books: r.many.booksTable() })
    })
    const Book = defineModel({
      schema,
      table: 'booksTable',
      relations: r => ({
        author: r.one.authorsTable({
          from: r.booksTable.authorId,
          to: r.authorsTable.id
        }),
        editions: r.many.editionsTable(),
        genres: r.many.genresTable({
          from: r.booksTable.id.through(r.booksGenresTable.bookId),
          to: r.genresTable.id.through(r.booksGenresTable.genreId)
        })
      }),
      ownedRelations: ['editions']
    })
    const Edition = defineModel({
      schema,
      table: 'editionsTable',
      relations: r => ({
        book: r.one.booksTable({
          from: r.editionsTable.bookId,
          to: r.booksTable.id
        })
      })
    })
    const Genre = defineModel({ schema, table: 'genresTable' })
    const CatalogItem = defineModel({ schema, table: 'catalogItemsTable' })
    const Setting = defineModel({
      schema,
      table: 'settingsTable'
    })

    const drizzleClient = await PGlite.create()
    const drizzleAdapter = createDrizzleAdapter({
      models: { Author, Genre, Book, Edition, CatalogItem, Setting },
      database: relations => drizzle({ client: drizzleClient, relations }),
      deleteExpiredRecordsEvery: false
    })
    const app = new Application({
      basePath,
      config: { log: { silent: true } },
      adapters: { objection, drizzle: drizzleAdapter }
    })

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await objection.knex.schema
        .createTable('Member', table => {
          table.increments('id').primary()
          table.string('username')
          table.string('hash')
          table.timestamp('lastLogin')
        })
        .createTable('Note', table => {
          table.increments('id').primary()
          table.string('text')
        })
      await drizzleClient.exec(`
        CREATE TABLE authors (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE books (
          id SERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          author_id INTEGER REFERENCES authors(id) ON DELETE CASCADE
        );
        CREATE TABLE editions (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE
        );
        CREATE TABLE genres (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE books_genres (
          book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          genre_id INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
          PRIMARY KEY (book_id, genre_id)
        );
        CREATE SCHEMA catalog;
        CREATE TABLE catalog.items (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `)
      // Pre-existing rows truncated by seed:
      await drizzleAdapter.db
        .insert(catalogItemsTable)
        .values({ id: 99, name: 'Stale' })

      const writeSeed = (filename: string, content: unknown) =>
        fs.writeFile(
          path.join(basePath, 'seeds', filename),
          typeof content === 'string' ? content : JSON.stringify(content)
        )

      await writeSeed('members.json', [
        { username: 'ada', password: 'open sesame' }
      ])
      await writeSeed('notes.json', [{ text: 'hello' }])
      await writeSeed('authors.json', [
        {
          id: 5,
          name: 'Frank Herbert',
          books: [
            {
              id: 10,
              title: 'Dune',
              editions: [{ id: 20, name: 'First' }],
              genres: [{ '#id': 'sf', 'name': 'Sci-Fi' }]
            },
            {
              id: 11,
              title: 'Dune Messiah',
              genres: [{ '#ref': 'sf' }]
            }
          ]
        }
      ])
      await writeSeed('catalog-items.json', [{ id: 3, name: 'Fresh Widget' }])
      await writeSeed('settings.json', [{ key: 'theme', value: 'dark' }])

      // `seed` and `listAssetConfig` come from source while `@ditojs/app`
      // resolves types to `dist/`, so bridge the private-field mismatch:
      const cliApp = app as unknown as Parameters<typeof seed>[0]
      expect(await seed(cliApp)).toBe(true)

      // Objection models seeded & UserMixin password hashed:
      const member = await Member.query().findOne({ username: 'ada' })
      expect(await member!.$verifyPassword('open sesame')).toBe(true)
      expect(await Note.query()).toMatchObject([{ text: 'hello' }])

      // Drizzle models seeded with explicit ids, #id/#ref, pgSchema, and
      // sequence sync:
      const [sciFi] = await drizzleAdapter.db
        .select()
        .from(genresTable)
        .where(eq(genresTable.name, 'Sci-Fi'))
      expect(sciFi).toBeDefined()
      expect(await drizzleAdapter.db.select().from(editionsTable)).toEqual([
        { id: 20, name: 'First', bookId: 10 }
      ])
      expect(
        await drizzleAdapter.db.select().from(booksGenresTable)
      ).toHaveLength(
        2
      )
      expect(await drizzleAdapter.db.select().from(catalogItemsTable)).toEqual([
        { id: 3, name: 'Fresh Widget' }
      ])
      const [nextAuthor] = await drizzleAdapter.db
        .insert(authorsTable)
        .values({ name: 'Next' })
        .returning()
      expect(nextAuthor.id).toBeGreaterThan(5)
      expect(await drizzleAdapter.db.select().from(settingsTable)).toEqual([
        { key: 'theme', value: 'dark' }
      ])

      // Seeding a child model supports inline belongs-to and bare/inline links:
      await fs.rm(path.join(basePath, 'seeds', 'authors.json'))
      await writeSeed('books.json', [
        {
          title: 'Children of Dune',
          author: { name: 'Inline Author' },
          genres: [{ id: sciFi.id }, { name: 'Classic' }]
        }
      ])
      expect(await seed(cliApp, '--adapter=drizzle')).toBe(true)
      const [childrenBook] = await drizzleAdapter.db
        .select()
        .from(booksTable)
        .where(eq(booksTable.title, 'Children of Dune'))
      expect(childrenBook.authorId).toBeGreaterThan(5)
      expect(
        await drizzleAdapter.db.select().from(booksGenresTable)
      ).toHaveLength(2)

      // listAssetConfig works cleanly when both adapters are registered:
      expect(await listAssetConfig(cliApp)).toBe(true)
    } finally {
      infoSpy.mockRestore()
      await objection.knex.destroy()
      await drizzleClient.close()
      await fs.rm(basePath, { recursive: true, force: true })
    }
  })

  it('selects adapters by custom Application adapter keys with --adapter=<key>', async () => {
    const basePath = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-seed-keys-'))
    await fs.mkdir(path.join(basePath, 'seeds'))
    class Item extends Model {
      static properties = { name: { type: 'string' } }
    }
    class Archive extends Model {
      static properties = { title: { type: 'string' } }
    }
    const sqlite = {
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    }
    const main = createObjectionAdapter({
      knex: sqlite,
      models: { Item },
      deleteExpiredRecordsEvery: false
    })
    const legacy = createObjectionAdapter({
      knex: sqlite,
      models: { Archive },
      deleteExpiredRecordsEvery: false
    })
    const app = new Application({
      basePath,
      config: { log: { silent: true } },
      adapters: { main, legacy }
    })
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await main.knex.schema.createTable('Item', table => {
        table.increments('id')
        table.string('name')
      })
      await legacy.knex.schema.createTable('Archive', table => {
        table.increments('id')
        table.string('title')
      })
      await fs.writeFile(
        path.join(basePath, 'seeds', 'items.json'),
        JSON.stringify([{ name: 'Widget' }])
      )
      await fs.writeFile(
        path.join(basePath, 'seeds', 'archives.json'),
        JSON.stringify([{ title: 'Old' }])
      )

      const cliApp = app as unknown as Parameters<typeof seed>[0]
      expect(await seed(cliApp, '--adapter=main')).toBe(true)
      expect(await Item.query()).toMatchObject([{ name: 'Widget' }])
      expect(await Archive.query()).toEqual([])

      expect(await seed(cliApp, '--adapter=legacy')).toBe(true)
      expect(await Archive.query()).toMatchObject([{ title: 'Old' }])

      await expect(seed(cliApp, '--adapter=unknown')).rejects.toThrow(
        `Unknown adapter: 'unknown'.`
      )
    } finally {
      infoSpy.mockRestore()
      await main.knex.destroy()
      await legacy.knex.destroy()
      await fs.rm(basePath, { recursive: true, force: true })
    }
  })

  // Vitest handles JSON imports itself, so loading JSON seeds is verified in
  // a plain Node.js process:
  it(
    'imports JSON seeds in plain Node.js via @ditojs/app CLI',
    { timeout: 30_000 },
    async () => {
      const basePath = await fs.mkdtemp(
        path.join(os.tmpdir(), 'dito-seed-node-')
      )
      await fs.mkdir(path.join(basePath, 'seeds'))
      try {
        await fs.writeFile(
          path.join(basePath, 'seeds', 'Author.json'),
          '[{ "name": "Ada" }]'
        )
        const getUrl = (rel: string) =>
          JSON.stringify(
            pathToFileURL(path.resolve(import.meta.dirname, rel)).href
          )
        const script = `
        const { Application } = await import('@ditojs/app')
        const { createObjectionAdapter, Model } = await import('@ditojs/objection')
        const { seed } = await import(${
          getUrl('../../packages/app/src/cli/db/seed.ts')
        })
        class Author extends Model {
          static properties = { name: { type: 'string' } }
        }
        const adapter = createObjectionAdapter({
          knex: {
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true
          },
          models: { Author }
        })
        const app = new Application({
          basePath: ${JSON.stringify(basePath)},
          config: { log: { silent: true } },
          adapters: { main: adapter }
        })
        await adapter.knex.schema.createTable('Author', table => {
          table.increments('id')
          table.string('name')
        })
        await seed(app)
        await adapter.knex.destroy()
      `
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [
            '--conditions=@ditojs/source',
            '--input-type=module',
            '--eval',
            script
          ],
          { env: { ...process.env, NO_COLOR: '1' } }
        )
        expect(stdout).toContain('Author.json: 1 seed records created.')
      } finally {
        await fs.rm(basePath, { recursive: true, force: true })
      }
    }
  )
})
