import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import {
  bigserial,
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { z } from 'zod'
import { Application } from '@ditojs/app'
import { createApi, createHono, HttpError } from '@ditojs/server'
import { createDrizzleAdapter } from './adapter.ts'
import { defineModelController, parseId } from './controller.ts'
import { checkDuration } from '@ditojs/app/internal'
import { createExpiredRecordsCleanup } from './expiry.ts'
import { defineFilter } from './filters.ts'
import { findKeysById, findMany } from './loader.ts'
import { defineModel } from './model.ts'
import {
  deleteRecord,
  insertRecord,
  patchRecord,
  validateRecord
} from './records.ts'
import { seedModel } from './seed.ts'
import { buildOrderBy, buildWhere } from './shapes.ts'
import { patchRecord as patchRowRecord, stripWritableData } from './save.ts'
import { versionHeader } from './version.ts'
import type { DrizzleDb, Row } from './types.ts'

describe('PR #990 review fixes', () => {
  describe('model, relations, shapes, filters, duration, and expiry unit checks', () => {
    const unitTable = pgTable('unit_items', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      day: date('day', { mode: 'date' })
    })
    const unitOther = pgTable('unit_others', {
      id: serial('id').primaryKey(),
      itemId: integer('item_id').references(() => unitTable.id)
    })
    const unitSchema = { unitItems: unitTable, unitOthers: unitOther }

    it('rejects PgDate as a version column and guards prototype keys', () => {
      expect(() =>
        defineModel({
          schema: unitSchema,
          table: 'unitItems',
          properties: { day: { version: true } }
        })
      ).toThrow(/Invalid version column/)

      const UnitItem = defineModel({ schema: unitSchema, table: 'unitItems' })
      expect(() => UnitItem.getColumn('toString')).toThrow(/Unknown column/)
    })

    it('rejects relation/property collisions and duplicate relations on shared tables', async () => {
      const app = new Application({ config: { log: false } })
      await app.setup()

      const Colliding = defineModel({
        schema: unitSchema,
        table: 'unitItems',
        properties: {
          others: { depends: ['name'], get: row => row.name }
        },
        relations: r => ({
          others: r.many.unitOthers({
            from: r.unitItems.id,
            to: r.unitOthers.itemId
          })
        })
      })
      const Other = defineModel({ schema: unitSchema, table: 'unitOthers' })
      expect(() =>
        createDrizzleAdapter(app, {
          models: { Colliding, Other },
          createDatabase: relations => drizzle.mock({ relations }) as any
        })
      ).toThrow(/collides with a column or property/)

      const First = defineModel({
        schema: unitSchema,
        table: 'unitItems',
        relations: r => ({
          others: r.many.unitOthers({
            from: r.unitItems.id,
            to: r.unitOthers.itemId
          })
        })
      })
      const Second = defineModel({
        schema: unitSchema,
        table: 'unitItems',
        relations: r => ({
          others: r.many.unitOthers({
            from: r.unitItems.id,
            to: r.unitOthers.itemId
          })
        })
      })
      expect(() =>
        createDrizzleAdapter(app, {
          models: { First, Second, Other },
          createDatabase: relations => drizzle.mock({ relations }) as any
        })
      ).toThrow(/Duplicate relation 'others'/)
    })

    it('validates Where clauses, RAW operators, OR short-circuit, and buildOrderBy', () => {
      const UnitItem = defineModel({ schema: unitSchema, table: 'unitItems' })

      expect(() => buildWhere(UnitItem, { AND: {} as any })).toThrow(
        /Invalid 'AND' condition/
      )
      expect(() => buildWhere(UnitItem, { OR: {} as any })).toThrow(
        /Invalid 'OR' condition/
      )
      expect(() => buildWhere(UnitItem, { RAW: null as any })).toThrow(
        /Invalid 'RAW' condition/
      )
      expect(() => buildWhere(UnitItem, { NOT: null as any })).toThrow(
        /Invalid 'NOT' condition/
      )
      // Unrestricted OR branch short-circuits to undefined (TRUE):
      expect(
        buildWhere(UnitItem, { OR: [{}, { name: 'Alpha' }] })
      ).toBeUndefined()
      // RAW callback receives `(table, ops)`:
      let receivedOps = false
      const rawSql = buildWhere(UnitItem, {
        RAW: (t, ops) => {
          receivedOps = typeof ops?.eq === 'function'
          return ops.eq(t.name, 'Alpha')
        }
      })
      expect(receivedOps).toBe(true)
      expect(rawSql).toBeDefined()

      expect(() => buildOrderBy(UnitItem, { name: 'up' as any })).toThrow(
        /Invalid order direction/
      )
      expect(() =>
        buildOrderBy(UnitItem, { name: 'asc first extra' as any })
      ).toThrow(/Invalid order direction/)
      expect(
        buildOrderBy(UnitItem, { name: 'desc   last' as any })
      ).toHaveLength(1)
    })

    it('rejects non-finite and non-string/number durations', () => {
      expect(() =>
        checkDuration('test', Infinity, { min: 1, usage: 'bad' })
      ).toThrow(/Invalid duration/)
      expect(() =>
        checkDuration('test', {} as any, { min: 1, usage: 'bad' })
      ).toThrow(/Invalid duration/)
    })

    it('prevents overlapping expiry runs, clears prior timer, and awaits stop', async () => {
      const app = new Application({ config: { log: false } })
      await app.setup()

      let calls = 0
      let releaseFirst!: () => void
      const firstStarted = new Promise<void>(resolve => {
        const fakeAdapter = {
          deleteExpiredRecords: () => {
            calls++
            if (calls === 1) {
              resolve()
              return new Promise<void>(r => {
                releaseFirst = r
              })
            }
            return Promise.resolve()
          }
        } as any
        createExpiredRecordsCleanup(app, () => fakeAdapter, {
          sessionModels: new Set(),
          interval: 15
        })
      })

      // Repeated `after:start` should clear the prior timer rather than leak:
      await app.emit('after:start')
      await app.emit('after:start')
      await firstStarted
      // Wait for at least two more interval ticks while first run is in-flight:
      await new Promise(r => setTimeout(r, 45))
      expect(calls).toBe(1)

      let stopped = false
      const stopPromise = app.emit('before:stop').then(() => {
        stopped = true
      })
      await new Promise(r => setTimeout(r, 15))
      expect(stopped).toBe(false)
      releaseFirst()
      await stopPromise
      expect(stopped).toBe(true)
    })
  })

  describe('end-to-end DB, controller, relation, graph, version, and records fixes', () => {
    const books = pgTable('rf_books', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      published: boolean('published').notNull().default(true),
      featuredEditionId: integer('featured_edition_id'),
      secretAuthorId: integer('secret_author_id'),
      updatedAt: timestamp('updated_at'),
      createdAt: timestamp('created_at')
    })

    const authors = pgTable('rf_authors', {
      id: serial('id').primaryKey(),
      name: text('name').notNull()
    })

    const editions = pgTable('rf_editions', {
      id: serial('id').primaryKey(),
      bookId: integer('book_id').references(() => books.id),
      name: text('name').notNull(),
      active: boolean('active').notNull().default(true),
      version: integer('version'),
      createdAt: timestamp('created_at'),
      updatedAt: timestamp('updated_at')
    })

    const profiles = pgTable('rf_profiles', {
      id: serial('id').primaryKey(),
      bookId: integer('book_id').references(() => books.id),
      bio: text('bio').notNull()
    })

    const covers = pgTable('rf_covers', {
      id: serial('id').primaryKey(),
      title: text('title').notNull()
    })

    const albums = pgTable('rf_albums', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      coverId: integer('cover_id').references(() => covers.id)
    })

    const tags = pgTable('rf_tags', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      active: boolean('active').notNull().default(true)
    })

    const bookTags = pgTable(
      'rf_book_tags',
      {
        bookId: integer('book_id')
          .notNull()
          .references(() => books.id),
        tagId: integer('tag_id')
          .notNull()
          .references(() => tags.id),
        order: integer('order').notNull().default(0)
      },
      t => [primaryKey({ columns: [t.bookId, t.tagId] })]
    )

    const naturalKeys = pgTable('rf_natural_keys', {
      code: text('code').primaryKey(),
      label: text('label').notNull()
    })

    const stringVersioned = pgTable('rf_string_versioned', {
      id: serial('id').primaryKey(),
      name: text('name').notNull(),
      version: timestamp('version', { mode: 'string' })
    })

    const bigSerialItems = pgTable('rf_big_items', {
      id: bigserial('id', { mode: 'bigint' }).primaryKey(),
      name: text('name').notNull()
    })

    const treeNodes = pgTable('rf_tree_nodes', {
      id: serial('id').primaryKey(),
      parentId: integer('parent_id'),
      name: text('name').notNull()
    })

    const embeddedDocs = pgTable('rf_embedded_docs', {
      id: serial('id').primaryKey(),
      file: jsonb('file')
    })

    const containers = pgTable('rf_containers', {
      id: serial('id').primaryKey(),
      doc: jsonb('doc')
    })

    const assetsTable = pgTable('rf_assets', {
      id: serial('id').primaryKey(),
      key: text('key').notNull().unique(),
      storage: text('storage').notNull(),
      file: jsonb('file').notNull(),
      count: integer('count').notNull().default(0),
      createdAt: timestamp('created_at').notNull(),
      updatedAt: timestamp('updated_at').notNull()
    })

    const rfSchema = {
      books,
      authors,
      editions,
      profiles,
      covers,
      albums,
      tags,
      bookTags,
      naturalKeys,
      stringVersioned,
      bigSerialItems,
      treeNodes,
      embeddedDocs,
      containers,
      assets: assetsTable
    }

    const rfDdl = `
      CREATE TABLE rf_authors (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE rf_books (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        published BOOLEAN NOT NULL DEFAULT true,
        featured_edition_id INTEGER,
        secret_author_id INTEGER REFERENCES rf_authors(id),
        created_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ
      );
      CREATE TABLE rf_editions (
        id SERIAL PRIMARY KEY,
        book_id INTEGER REFERENCES rf_books(id),
        name TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        version INTEGER,
        created_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ
      );
      ALTER TABLE rf_books
        ADD CONSTRAINT rf_books_featured_edition_fkey
        FOREIGN KEY (featured_edition_id) REFERENCES rf_editions(id);
      CREATE TABLE rf_profiles (
        id SERIAL PRIMARY KEY,
        book_id INTEGER REFERENCES rf_books(id),
        bio TEXT NOT NULL
      );
      CREATE TABLE rf_covers (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL
      );
      CREATE TABLE rf_albums (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        cover_id INTEGER REFERENCES rf_covers(id)
      );
      CREATE TABLE rf_tags (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true
      );
      CREATE TABLE rf_book_tags (
        book_id INTEGER NOT NULL REFERENCES rf_books(id),
        tag_id INTEGER NOT NULL REFERENCES rf_tags(id),
        "order" INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (book_id, tag_id)
      );
      CREATE TABLE rf_natural_keys (
        code TEXT PRIMARY KEY,
        label TEXT NOT NULL
      );
      CREATE TABLE rf_string_versioned (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        version TIMESTAMPTZ
      );
      CREATE TABLE rf_big_items (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE rf_tree_nodes (
        id SERIAL PRIMARY KEY,
        parent_id INTEGER,
        name TEXT NOT NULL
      );
      CREATE TABLE rf_embedded_docs (
        id SERIAL PRIMARY KEY,
        file JSONB
      );
      CREATE TABLE rf_containers (
        id SERIAL PRIMARY KEY,
        doc JSONB
      );
      CREATE TABLE rf_assets (
        id SERIAL PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        storage TEXT NOT NULL,
        file JSONB NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );
    `

    let client: PGlite
    let storageDir: string
    let app: Application
    let adapter: ReturnType<typeof createDrizzleAdapter>
    let db: DrizzleDb
    let editionHookEvents: string[]
    let failNextInsertHook = false
    let failNextUpdateHook = false
    let failNextDeleteHook = false
    let outOfBandBump: (() => Promise<void>) | null = null

    const Author = defineModel({
      schema: rfSchema,
      table: 'authors'
    })

    const Edition = defineModel({
      schema: rfSchema,
      table: 'editions',
      timestamps: true,
      properties: {
        name: { required: true },
        version: { version: true }
      },
      relations: r => ({
        book: r.one.books({
          from: r.editions.bookId,
          to: r.books.id
        })
      }),
      hooks: {
        'before:update': async ({ items }) => {
          editionHookEvents.push(`before:update:${items[0].id}`)
          if (outOfBandBump) {
            const fn = outOfBandBump
            outOfBandBump = null
            await fn()
          }
        },
        'after:insert': async () => {
          if (failNextInsertHook) {
            failNextInsertHook = false
            throw new Error('hook-insert-fail')
          }
        },
        'after:update': async ({ items }) => {
          editionHookEvents.push(`after:update:${items[0].id}`)
          if (failNextUpdateHook) {
            failNextUpdateHook = false
            throw new Error('hook-update-fail')
          }
        },
        'after:delete': async () => {
          if (failNextDeleteHook) {
            failNextDeleteHook = false
            throw new Error('hook-delete-fail')
          }
        }
      }
    })

    const Profile = defineModel({
      schema: rfSchema,
      table: 'profiles',
      properties: { bio: { required: true } }
    })

    const Cover = defineModel({
      schema: rfSchema,
      table: 'covers',
      properties: { title: { required: true } }
    })

    const Album = defineModel({
      schema: rfSchema,
      table: 'albums',
      ownedRelations: ['cover'],
      relations: r => ({
        cover: r.one.covers({
          from: r.albums.coverId,
          to: r.covers.id
        })
      })
    })

    const Tag = defineModel({
      schema: rfSchema,
      table: 'tags'
    })

    const Book = defineModel({
      schema: rfSchema,
      table: 'books',
      timestamps: true,
      ownedRelations: ['editions', 'profile'],
      properties: {
        name: { required: true },
        secretAuthorId: { hidden: true },
        nameLen: { sql: t => sql<number>`length(${t.name})` },
        authorSummary: {
          depends: ['secretAuthor.name'],
          get: row => row.secretAuthor
        }
      },
      relations: r => ({
        secretAuthor: r.one.authors({
          from: r.books.secretAuthorId,
          to: r.authors.id
        }),
        featuredEdition: r.one.editions({
          from: r.books.featuredEditionId,
          to: r.editions.id
        }),
        editions: r.many.editions({
          from: r.books.id,
          to: r.editions.bookId,
          where: { active: true }
        }),
        allEditions: r.many.editions({
          from: r.books.id,
          to: r.editions.bookId
        }),
        profile: r.one.profiles({
          from: r.books.id,
          to: r.profiles.bookId
        }),
        tags: r.many.tags({
          from: r.books.id.through(r.bookTags.bookId),
          to: r.tags.id.through(r.bookTags.tagId),
          where: { active: true }
        })
      })
    })

    const NaturalKey = defineModel({
      schema: rfSchema,
      table: 'naturalKeys',
      properties: {
        code: { required: true },
        label: { required: true }
      }
    })

    const StringVersioned = defineModel({
      schema: rfSchema,
      table: 'stringVersioned',
      properties: {
        name: { required: true },
        version: { version: true }
      }
    })

    const BigSerialItem = defineModel({
      schema: rfSchema,
      table: 'bigSerialItems'
    })

    const TreeNode = defineModel({
      schema: rfSchema,
      table: 'treeNodes',
      ownedRelations: ['children'],
      relations: r => ({
        children: r.many.treeNodes({
          from: r.treeNodes.id,
          to: r.treeNodes.parentId
        })
      })
    })

    const EmbeddedDoc = defineModel({
      schema: rfSchema,
      table: 'embeddedDocs',
      assets: { file: { storage: 'mem' } },
      properties: { file: { type: 'asset' } }
    })

    const Container = defineModel({
      schema: rfSchema,
      table: 'containers',
      properties: { doc: { type: 'EmbeddedDoc' } }
    })

    const Asset = defineModel({
      schema: rfSchema,
      table: 'assets'
    })

    beforeAll(async () => {
      client = await PGlite.create()
      await client.exec(rfDdl)
      storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-rf-'))

      app = new Application({
        config: {
          log: false,
          storages: {
            mem: {
              type: 'disk',
              url: 'http://localhost/mem/',
              path: storageDir
            }
          }
        }
      })
      await app.setup()

      adapter = createDrizzleAdapter(app, {
        models: {
          Author,
          Book,
          Edition,
          Profile,
          Cover,
          Album,
          Tag,
          NaturalKey,
          StringVersioned,
          BigSerialItem,
          TreeNode,
          EmbeddedDoc,
          Container,
          Asset
        },
        createDatabase: relations => drizzle({ client, relations })
      })
      db = adapter.db
    })

    afterAll(async () => {
      await client.close()
      await fs.rm(storageDir, { recursive: true, force: true })
    })

    beforeEach(() => {
      editionHookEvents = []
      failNextInsertHook = false
      failNextUpdateHook = false
      failNextDeleteHook = false
      outOfBandBump = null
    })

    it('enforces shape.query on findKeysById, controller PATCH/DELETE, and relation setupParent (CRITICAL #1)', async () => {
      const pubBookId = await insertRecord(Book, {
        name: 'Published Book',
        published: true
      })
      const draftBookId = await insertRecord(Book, {
        name: 'Draft Book',
        published: false
      })
      const draftEditionId = await insertRecord(Edition, {
        bookId: draftBookId,
        name: 'Draft Ed'
      })

      const publishedQueryShape = {
        query: (qDb: DrizzleDb) =>
          qDb.select().from(books).where(eq(books.published, true))
      }

      // Direct `findKeysById` enforces `shape.query`, `shape.where`, and
      // missing keys:
      expect(
        await findKeysById(db, Book, draftBookId, [], publishedQueryShape)
      ).toBeUndefined()
      expect(
        await findKeysById(db, Book, pubBookId, ['name'], publishedQueryShape)
      ).toMatchObject({ id: pubBookId, name: 'Published Book' })
      // Query returning partial columns falls back to DB to fetch requested
      // keys:
      expect(
        await findKeysById(db, Book, pubBookId, ['name'], {
          query: (qDb: DrizzleDb) =>
            qDb
              .select({ id: books.id })
              .from(books)
              .where(eq(books.published, true))
        })
      ).toMatchObject({ id: pubBookId, name: 'Published Book' })
      // `shape.query` + `scope` throws on both `findKeysById` and `findMany`:
      await expect(
        findKeysById(db, Book, pubBookId, [], publishedQueryShape, {
          condition: eq(books.id, pubBookId)
        })
      ).rejects.toThrow(/Unable to narrow/)
      await expect(
        findMany(db, Book, {
          shape: publishedQueryShape,
          scope: { condition: eq(books.id, pubBookId) }
        })
      ).rejects.toThrow(/Unable to narrow/)

      // Controller with `find: { query }` blocks PATCH/DELETE and child
      // relation routes on excluded rows:
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: Book,
              path: 'books',
              authorize: true,
              find: publishedQueryShape,
              actions: {
                'get': true,
                'get :id': true,
                'patch :id': true,
                'delete :id': true,
                // Undefined action in layer is ignored cleanly:
                'post': undefined
              },
              relations: {
                editions: {
                  actions: { 'get': true, 'get :id': true }
                }
              }
            })
          ]
        })
      )

      expect(
        (
          await hono.fetch(
            new Request(`http://localhost/api/books/${draftBookId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'Hijacked' })
            })
          )
        ).status
      ).toBe(404)
      expect(
        (
          await hono.fetch(
            new Request(`http://localhost/api/books/${draftBookId}`, {
              method: 'DELETE'
            })
          )
        ).status
      ).toBe(404)
      expect(
        (
          await hono.fetch(
            new Request(
              `http://localhost/api/books/${draftBookId}/editions/${
                draftEditionId
              }`
            )
          )
        ).status
      ).toBe(404)
      // Published book still accessible:
      expect(
        (
          await hono.fetch(
            new Request(`http://localhost/api/books/${pubBookId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'Updated Pub' })
            })
          )
        ).status
      ).toBe(200)
    })

    it('supports sqlProperties ordering and duplicate IDs in shape.query, and strips added keys in unasked relations', async () => {
      const authorId = await insertRecord(Author, { name: 'Ada' })
      const b1 = await insertRecord(Book, {
        name: 'Short',
        secretAuthorId: authorId
      })
      const b2 = await insertRecord(Book, {
        name: 'Much Longer Title',
        secretAuthorId: authorId
      })

      // `shape.query` returning duplicate rows ordered by SQL property
      // `nameLen`:
      const ordered = (await findMany(db, Book, {
        shape: {
          query: async qDb => {
            const rows = await qDb
              .select()
              .from(books)
              .where(sql`${books.id} IN (${b1}, ${b2})`)
            return [...rows, rows[0]]
          },
          orderBy: { nameLen: 'desc' }
        }
      })) as Row[]
      expect(ordered.map(r => r.name)).toContain('Much Longer Title')
      expect(ordered).toHaveLength(3)

      // Unasked relation returned by a computed `get` property has its `added`
      // keys stripped:
      const loaded = (await findMany(db, Book, {
        shape: {
          where: { id: b1 },
          properties: { id: true, authorSummary: true }
        }
      })) as Row[]
      expect(loaded[0].authorSummary).toStrictEqual({ name: 'Ada' })
      expect('id' in loaded[0].authorSummary).toBe(false)
      expect('secretAuthor' in loaded[0]).toBe(false)
    })

    it('blocks relation FK hijacking across stripWritableData, non-transacted relation controllers, and nested graphs (CRITICAL #2)', async () => {
      const authorId = await insertRecord(Author, { name: 'Secret' })
      const bookA = await insertRecord(Book, { name: 'Book A' })
      const bookB = await insertRecord(Book, { name: 'Book B' })

      // `stripWritableData` drops `hasForeignKey` relation whose FK column is
      // hidden, and drops relations entirely when `graph: false`:
      const stripped = stripWritableData(
        adapter,
        Book,
        {
          name: 'Test',
          secretAuthorId: authorId,
          secretAuthor: { id: authorId }
        },
        { graph: true }
      )
      expect(stripped).toStrictEqual({ name: 'Test' })
      expect(
        stripWritableData(
          adapter,
          Book,
          { name: 'Test', editions: [{ name: 'X' }] },
          { graph: false }
        )
      ).toStrictEqual({ name: 'Test' })

      // Non-transacted relation controller (`transacted: false`, `graph:
      // true`):
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: Book,
              path: 'books',
              authorize: true,
              graph: true,
              transacted: false,
              actions: { 'get :id': true, 'patch :id': true },
              relations: {
                editions: {
                  actions: { 'get': true, 'post': true, 'patch :id': true }
                }
              }
            })
          ]
        })
      )

      // POST with forged `bookId` and forged `book: { id: bookB }` still binds
      // to `bookA`:
      const created = await hono.fetch(
        new Request(`http://localhost/api/books/${bookA}/editions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Ed 1',
            bookId: bookB,
            book: { id: bookB }
          })
        })
      )
      expect(created.status).toBe(201)
      const createdBody = await created.json()
      expect(createdBody.bookId).toBe(bookA)

      // Non-transacted PATCH attempting to move via `bookId` OR `book: { id }`
      // OR `book: null` returns 404 without mutating DB:
      for (const payload of [
        { bookId: bookB },
        { book: { id: bookB } },
        { book: null },
        { book: { '#ref': 'nope' } }
      ]) {
        const res = await hono.fetch(
          new Request(
            `http://localhost/api/books/${bookA}/editions/${createdBody.id}`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            }
          )
        )
        expect(res.status).toBe(404)
      }

      // Same-parent `book: { id: bookA }` succeeds:
      const sameParentRes = await hono.fetch(
        new Request(
          `http://localhost/api/books/${bookA}/editions/${createdBody.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Ed 1b', book: { id: bookA } })
          }
        )
      )
      expect(sameParentRes.status).toBe(200)
      const [dbEd] = await db
        .select()
        .from(editions)
        .where(eq(editions.id, createdBody.id))
      expect(dbEd.bookId).toBe(bookA)
      expect(dbEd.name).toBe('Ed 1b')

      // Nested graph save ignores `{ book: { id: bookB } }` inside owned
      // `editions`:
      const graphPatch = await hono.fetch(
        new Request(`http://localhost/api/books/${bookA}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            editions: [
              { id: createdBody.id, name: 'Ed 1c', book: { id: bookB } }
            ]
          })
        })
      )
      expect(graphPatch.status).toBe(200)
      const [dbEdAfter] = await db
        .select()
        .from(editions)
        .where(eq(editions.id, createdBody.id))
      expect(dbEdAfter.bookId).toBe(bookA)
    })

    it('resolves parentKey lazily in relation authorize, enforces relation.where, and runs hooks on key relate/unrelate (HIGH #7, #9)', async () => {
      const bookA = await insertRecord(Book, { name: 'Rel Book A' })
      const bookB = await insertRecord(Book, { name: 'Rel Book B' })
      const activeEdA = await insertRecord(Edition, {
        bookId: bookA,
        name: 'Active A',
        active: true
      })
      const inactiveEdA = await insertRecord(Edition, {
        bookId: bookA,
        name: 'Inactive A',
        active: false
      })
      const activeEdB = await insertRecord(Edition, {
        bookId: bookB,
        name: 'Active B',
        active: true
      })
      const freeEd = await insertRecord(Edition, {
        bookId: null,
        name: 'Free Ed',
        active: true
      })
      const activeTag = await insertRecord(Tag, {
        name: 'ActiveTag',
        active: true
      })
      const inactiveTag = await insertRecord(Tag, {
        name: 'InactiveTag',
        active: false
      })

      let authSawName: string | undefined
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: Book,
              path: 'books',
              authorize: true,
              actions: { 'get :id': true },
              relations: {
                editions: {
                  authorize: async ({ fetchRecord }) => {
                    const rec = await fetchRecord({
                      find: { properties: { id: true, name: true } }
                    })
                    authSawName = rec.name
                    return true
                  },
                  actions: { 'get :id': true }
                },
                allEditions: {
                  actions: { 'get': true, 'post': true, 'delete :id': true }
                },
                tags: {
                  actions: { 'get': true, 'post': true, 'delete :id': true }
                }
              }
            })
          ]
        })
      )

      // HIGH #7: `authorize` calling `fetchRecord({ find })` succeeds for own
      // active child:
      const okRes = await hono.fetch(
        new Request(`http://localhost/api/books/${bookA}/editions/${activeEdA}`)
      )
      expect(okRes.status).toBe(200)
      expect(authSawName).toBe('Active A')

      // HIGH #7 + #9: Cross-parent child and `relation.where`-excluded child
      // both 404 in `authorize`:
      expect(
        (
          await hono.fetch(
            new Request(
              `http://localhost/api/books/${bookA}/editions/${activeEdB}`
            )
          )
        ).status
      ).toBe(404)
      expect(
        (
          await hono.fetch(
            new Request(
              `http://localhost/api/books/${bookA}/editions/${inactiveEdA}`
            )
          )
        ).status
      ).toBe(404)
      // Missing parent 404s cleanly in `authorize`:
      expect(
        (
          await hono.fetch(
            new Request(
              `http://localhost/api/books/999999/editions/${activeEdA}`
            )
          )
        ).status
      ).toBe(404)

      // Non-owned `allEditions` relate + unrelate run hooks and advance
      // version:
      editionHookEvents = []
      const relRes = await hono.fetch(
        new Request(`http://localhost/api/books/${bookA}/all-editions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: freeEd })
        })
      )
      expect(relRes.status, await relRes.clone().text()).toBe(201)
      expect(editionHookEvents).toContain(`before:update:${freeEd}`)
      expect(editionHookEvents).toContain(`after:update:${freeEd}`)

      editionHookEvents = []
      const unrelRes = await hono.fetch(
        new Request(
          `http://localhost/api/books/${bookA}/all-editions/${freeEd}`,
          { method: 'DELETE' }
        )
      )
      expect(unrelRes.status).toBe(200)
      expect(await unrelRes.json()).toStrictEqual({ count: 1 })
      expect(editionHookEvents).toContain(`after:update:${freeEd}`)

      // HIGH #9: `through` relation with `where: { active: true }` rejects
      // relating inactive tag:
      expect(
        (
          await hono.fetch(
            new Request(`http://localhost/api/books/${bookA}/tags`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: inactiveTag })
            })
          )
        ).status
      ).toBe(404)
      expect(
        (
          await hono.fetch(
            new Request(`http://localhost/api/books/${bookA}/tags`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: activeTag })
            })
          )
        ).status
      ).toBe(201)
      expect(
        (
          await hono.fetch(
            new Request(
              `http://localhost/api/books/${bookA}/tags/${activeTag}`,
              {
                method: 'DELETE'
              }
            )
          )
        ).status
      ).toBe(200)
    })

    it('rejects unknown owned-one ids (HIGH #8), duplicate owned-many ids, clears FKs before delete, deduplicates links, and guards cycles', async () => {
      // HIGH #8 (parent-FK owned one):
      const albumId = await insertRecord(Album, {
        name: 'Album 1',
        cover: { title: 'Front' }
      })
      await expect(
        patchRecord(Album, albumId, {
          cover: { id: 999999, title: 'Foreign' }
        })
      ).rejects.toMatchObject({ status: 404 })

      // HIGH #8 (inverse owned one):
      const bookId = await insertRecord(Book, {
        name: 'Profiled Book',
        profile: { bio: 'Intro' }
      })
      await expect(
        patchRecord(Book, bookId, {
          profile: { id: 999999, bio: 'Foreign' }
        })
      ).rejects.toMatchObject({ status: 404 })

      // Duplicate IDs in owned many rejected with 400:
      const edId = await insertRecord(Edition, {
        bookId,
        name: 'Ed X',
        active: true
      })
      await expect(
        patchRecord(Book, bookId, {
          editions: [
            { id: edId, name: 'A' },
            { id: edId, name: 'B' }
          ]
        })
      ).rejects.toMatchObject({ status: 400 })

      // Clearing nullable `featuredEdition` while deleting that edition
      // succeeds without FK error, as does replacing it via `#ref`:
      await patchRecord(Book, bookId, { featuredEditionId: edId })
      await patchRecord(Book, bookId, {
        featuredEdition: { '#ref': 'replacement' },
        editions: [{ '#id': 'replacement', 'name': 'Replacement Ed' }]
      })
      const [bookRow] = await db
        .select()
        .from(books)
        .where(eq(books.id, bookId))
      expect(bookRow.featuredEditionId).not.toBeNull()
      expect(bookRow.featuredEditionId).not.toBe(edId)
      await patchRecord(Book, bookId, {
        featuredEdition: null,
        editions: []
      })
      const [clearedBook] = await db
        .select()
        .from(books)
        .where(eq(books.id, bookId))
      expect(clearedBook.featuredEditionId).toBeNull()

      // Links: duplicate target IDs deduplicated & `#ref` retained on replace:
      const t1 = await insertRecord(Tag, { name: 'T1', active: true })
      const t2 = await insertRecord(Tag, { name: 'T2', active: true })
      await patchRecord(Book, bookId, {
        tags: [
          { id: t1, order: 1 },
          { id: t1, order: 2 }
        ]
      })
      const links = await db
        .select()
        .from(bookTags)
        .where(eq(bookTags.bookId, bookId))
      expect(links).toHaveLength(1)
      expect(links[0].order).toBe(2)

      // Delta link remove + re-add of the same target succeeds cleanly:
      await patchRowRecord(
        adapter,
        db,
        Book,
        bookId,
        {
          tags: [
            { id: t1, $removed: true },
            { id: t1, order: 5 },
            { id: t2, order: 6 }
          ]
        },
        { graph: true, delta: true, fromClient: false }
      )
      const linksAfterDelta = await db
        .select()
        .from(bookTags)
        .where(eq(bookTags.bookId, bookId))
      expect(linksAfterDelta).toHaveLength(2)

      // Self-referential owned relation does not recurse infinitely on
      // loadStoredGraph when relation keys are present:
      const nodeId = await insertRecord(TreeNode, { name: 'Self' })
      await db
        .update(treeNodes)
        .set({ parentId: nodeId })
        .where(eq(treeNodes.id, nodeId))
      await patchRecord(TreeNode, nodeId, {
        name: 'Self Updated',
        children: [{ id: nodeId, name: 'Self Updated' }]
      })

      // Natural PK without default allowed on client POST, ignored on PATCH:
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: NaturalKey,
              path: 'natural',
              authorize: true,
              actions: { 'post': true, 'get :id': true, 'patch :id': true }
            })
          ]
        })
      )
      const natRes = await hono.fetch(
        new Request('http://localhost/api/natural', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'ABC', label: 'First' })
        })
      )
      expect(natRes.status).toBe(201)
      expect(await natRes.json()).toStrictEqual({ code: 'ABC', label: 'First' })
    })

    it('supports string timestamp versions (HIGH #5), strict +1ms advance, and atomic CAS 412', async () => {
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: StringVersioned,
              path: 'sv',
              authorize: true,
              actions: { 'post': true, 'get :id': true, 'patch :id': true }
            }),
            defineModelController({
              model: Edition,
              path: 'editions',
              authorize: true,
              transacted: false,
              actions: { 'get :id': true, 'patch :id': true }
            })
          ]
        })
      )

      const created = await hono.fetch(
        new Request('http://localhost/api/sv', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'V1' })
        })
      )
      expect(created.status).toBe(201)
      const v1 = created.headers.get(versionHeader)!
      const { id } = await created.json()
      expect(v1).toBeTruthy()

      // Immediate same-millisecond PATCH must advance version strictly:
      const p1 = await hono.fetch(
        new Request(`http://localhost/api/sv/${id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: v1
          },
          body: JSON.stringify({ name: 'V2' })
        })
      )
      expect(p1.status).toBe(200)
      const v2 = p1.headers.get(versionHeader)!
      expect(v2).not.toBe(v1)

      // Stale v1 fails with 412:
      const stale = await hono.fetch(
        new Request(`http://localhost/api/sv/${id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: v1
          },
          body: JSON.stringify({ name: 'Stale' })
        })
      )
      expect(stale.status).toBe(412)

      // Atomic CAS on non-transacted PATCH catches out-of-band concurrent
      // update (both non-null & null):
      const [edRow] = await db
        .insert(editions)
        .values({ name: 'Race', version: null })
        .returning()
      outOfBandBump = async () => {
        await db
          .update(editions)
          .set({ version: 99 })
          .where(eq(editions.id, edRow.id))
      }
      const raced = await hono.fetch(
        new Request(`http://localhost/api/editions/${edRow.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: 'null'
          },
          body: JSON.stringify({ name: 'Lost Update' })
        })
      )
      expect(raced.status).toBe(412)

      // Non-null version CAS race also returns 412:
      outOfBandBump = async () => {
        await db
          .update(editions)
          .set({ version: 100 })
          .where(eq(editions.id, edRow.id))
      }
      const racedNonNull = await hono.fetch(
        new Request(`http://localhost/api/editions/${edRow.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: '99'
          },
          body: JSON.stringify({ name: 'Lost Update 2' })
        })
      )
      expect(racedNonNull.status).toBe(412)

      // Date-based timestamp version strictly advances on rapid PATCH:
      const dateHono = createHono()
      const DateBook = defineModel({
        schema: rfSchema,
        table: 'books',
        timestamps: true,
        properties: { updatedAt: { version: true } }
      })
      DateBook.adapter = adapter
      dateHono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: DateBook,
              path: 'dbooks',
              authorize: true,
              actions: { 'get :id': true, 'patch :id': true }
            })
          ]
        })
      )
      const [dbRow] = await db
        .insert(books)
        .values({ name: 'Rapid', updatedAt: new Date(Date.now() + 10_000) })
        .returning()
      const dGet = await dateHono.fetch(
        new Request(`http://localhost/api/dbooks/${dbRow.id}`)
      )
      const dv1 = dGet.headers.get(versionHeader)!
      const dPatch = await dateHono.fetch(
        new Request(`http://localhost/api/dbooks/${dbRow.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: dv1
          },
          body: JSON.stringify({ name: 'Rapid 2' })
        })
      )
      expect(dPatch.status).toBe(200)
      expect(dPatch.headers.get(versionHeader)).not.toBe(dv1)

      // Past timestamp version advances to current time (`now > prevMs`):
      const [pastRow] = await db
        .insert(books)
        .values({ name: 'Past', updatedAt: new Date(Date.now() - 10_000) })
        .returning()
      const pGet = await dateHono.fetch(
        new Request(`http://localhost/api/dbooks/${pastRow.id}`)
      )
      const pv1 = pGet.headers.get(versionHeader)!
      const pPatch = await dateHono.fetch(
        new Request(`http://localhost/api/dbooks/${pastRow.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            [versionHeader]: pv1
          },
          body: JSON.stringify({ name: 'Past 2' })
        })
      )
      expect(pPatch.status).toBe(200)
      expect(pPatch.headers.get(versionHeader)).not.toBe(pv1)
    })

    it('validates reference keys, propagates trustedAssets into model-typed properties, and tightens parseId/filters/list params', async () => {
      // Invalid reference keys return ModelValidation 400:
      await expect(
        validateRecord(Book, {
          name: 'Bad Refs',
          featuredEdition: { id: 'not-an-int' },
          allEditions: [{ id: 'also-bad' }],
          tags: [{ id: 'nope' }]
        })
      ).rejects.toMatchObject({ status: 400 })

      // `trustedAssets` propagates to model-typed JSON property `Container.doc`
      // (no signature required):
      const validated = await validateRecord(Container, {
        doc: {
          file: {
            key: 'k1',
            name: 'a.txt',
            type: 'text/plain',
            size: 1
          }
        }
      })
      expect(validated.doc.file.key).toBe('k1')

      // `parseId` rejects scientific notation, hex, whitespace, and int32
      // overflow:
      expect(parseId(Book, '1e2')).toBeNull()
      expect(parseId(Book, '0x10')).toBeNull()
      expect(parseId(Book, ' 5 ')).toBeNull()
      expect(parseId(Book, '2147483648')).toBeNull()
      expect(parseId(Book, '99999999999999999999')).toBeNull()
      expect(parseId(Book, '42')).toBe(42)

      // Filters & list params:
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: Book,
              path: 'books',
              authorize: true,
              filters: {
                'by-name': defineFilter({
                  schema: z.string(),
                  where: ({ value }) => ({ name: value })
                }),
                'name': z.union([z.string(), z.array(z.string())]).nullable(),
                'featuredEditionId': z.string().transform(() => null),
                'secretAuthorId': z.string().transform(() => undefined)
              },
              actions: { get: true }
            })
          ]
        })
      )

      // Malformed filter without colon -> 400:
      expect(
        (
          await hono.fetch(
            new Request('http://localhost/api/books?filter=missingcolon')
          )
        ).status
      ).toBe(400)
      // Hyphenated filter name works:
      expect(
        (
          await hono.fetch(
            new Request('http://localhost/api/books?filter=by-name:"Book"')
          )
        ).status
      ).toBe(200)
      // Shorthand null, undefined, scalar, and array where work:
      expect(
        (
          await hono.fetch(
            new Request(
              'http://localhost/api/books?filter=featuredEditionId:null'
            )
          )
        ).status
      ).toBe(200)
      expect(
        (
          await hono.fetch(
            new Request('http://localhost/api/books?filter=secretAuthorId:null')
          )
        ).status
      ).toBe(200)
      expect(
        (
          await hono.fetch(
            new Request('http://localhost/api/books?filter=name:"A","B"')
          )
        ).status
      ).toBe(200)
      // Prototype order key & extra order token rejected:
      expect(
        (
          await hono.fetch(
            new Request('http://localhost/api/books?order=toString')
          )
        ).status
      ).toBe(400)
      expect(
        (
          await hono.fetch(
            new Request(
              'http://localhost/api/books?order=name%20asc%20first%20extra'
            )
          )
        ).status
      ).toBe(400)
    })

    it('auto-transacts record helpers (HIGH #11), supports nested transact savepoints, DataError codes, and bigserial/empty seedModel', async () => {
      // HIGH #11: failing after:insert rolls back insertRecord:
      failNextInsertHook = true
      await expect(
        insertRecord(Edition, { name: 'Should Rollback' })
      ).rejects.toThrow('hook-insert-fail')
      expect(
        await db
          .select()
          .from(editions)
          .where(eq(editions.name, 'Should Rollback'))
      ).toHaveLength(0)

      // Failing after:update rolls back patchRecord:
      const edId = await insertRecord(Edition, { name: 'Keep Name' })
      failNextUpdateHook = true
      await expect(
        patchRecord(Edition, edId, { name: 'Rolled Back Name' })
      ).rejects.toThrow('hook-update-fail')
      const [stillOriginal] = await db
        .select()
        .from(editions)
        .where(eq(editions.id, edId))
      expect(stillOriginal.name).toBe('Keep Name')

      // Failing after:delete rolls back deleteRecord:
      failNextDeleteHook = true
      await expect(deleteRecord(Edition, edId)).rejects.toThrow(
        'hook-delete-fail'
      )
      expect(
        await db.select().from(editions).where(eq(editions.id, edId))
      ).toHaveLength(1)

      // Nested `adapter.transact` uses savepoint (inner failure keeps outer tx
      // alive):
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          adapter,
          controllers: [
            defineModelController({
              model: Author,
              path: 'authors',
              authorize: true,
              transacted: true,
              actions: {
                'post savepoint': async context => {
                  const [outer] = await context.database
                    .insert(authors)
                    .values({ name: 'Outer' })
                    .returning()
                  await expect(
                    adapter.transact!(
                      {
                        var: { database: context.database },
                        set: () => {}
                      } as any,
                      async () => {
                        throw new Error('inner-abort')
                      }
                    )
                  ).rejects.toThrow('inner-abort')
                  return outer
                }
              }
            })
          ]
        })
      )
      const spRes = await hono.fetch(
        new Request('http://localhost/api/authors/savepoint', {
          method: 'POST'
        })
      )
      expect(spRes.status).toBe(200)

      // `toHttpError` handles nullish, prototype key, and 22003 DataError:
      expect(adapter.toHttpError!({ error: null } as any)).toBeUndefined()
      expect(
        adapter.toHttpError!({ error: { code: 'constructor' } } as any)
      ).toBeUndefined()
      const dataErr = adapter.toHttpError!({
        error: { code: '22003', message: 'out of range' }
      } as any)
      expect(dataErr).toBeInstanceOf(HttpError)
      expect(dataErr!.status).toBe(400)

      // Sorted asset key updates work cleanly for multiple unsorted keys:
      await adapter.assets!.createAssets(db, 'mem', [
        { key: 'z-key', name: 'z.txt', type: 'text/plain', size: 1 } as any,
        { key: 'a-key', name: 'a.txt', type: 'text/plain', size: 1 } as any
      ])
      await adapter.assets!.incrementCounts(db, [
        { key: 'z-key', name: 'z.txt' } as any,
        { key: 'a-key', name: 'a.txt' } as any
      ])
      await adapter.assets!.decrementCounts(db, ['a-key', 'z-key'])
      await adapter.assets!.incrementCounts(db, [
        { key: 'a-key', name: 'a.txt' } as any,
        { key: 'z-key', name: 'z.txt' } as any
      ])
      await adapter.assets!.decrementCounts(db, ['z-key', 'a-key'])
      expect(await adapter.assets!.getCount(db, 'a-key')).toBe(0)

      // `seedModel`: unknown model throws; nested, natural-PK, bigserial &
      // empty table sync cleanly:
      await expect(seedModel(adapter, 'toString', [])).rejects.toThrow(
        /Unknown model/
      )
      await seedModel(adapter, 'NaturalKey', [{ code: 'SEED1', label: 'One' }])
      await seedModel(adapter, 'Album', [
        { name: 'Seeded Album', cover: { title: 'Seeded Cover' } }
      ])
      const existingTagId = await insertRecord(Tag, {
        name: 'ExistingSeedTag',
        active: true
      })
      await seedModel(adapter, 'Book', [
        {
          name: 'Seeded Graph Book',
          secretAuthor: { name: 'Inline Seed Author' },
          editions: [{ name: 'Seeded Owned Ed' }],
          allEditions: [{ name: 'Seeded Non-Owned Ed' }],
          tags: [
            { id: existingTagId, order: 1 },
            { name: 'Inline Seed Tag', order: 2 }
          ]
        }
      ])
      await seedModel(adapter, 'BigSerialItem', [])
      const seededBigIds = await seedModel(adapter, 'BigSerialItem', [
        { id: 10n, name: 'Ten' }
      ])
      expect(seededBigIds).toStrictEqual([10n])
      const [nextBig] = await db
        .insert(bigSerialItems)
        .values({ name: 'Eleven' })
        .returning()
      expect(nextBig.id).toBe(11n)
    })
  })
})
