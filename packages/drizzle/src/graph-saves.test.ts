import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application, AssetFile } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import {
  Address,
  addresses,
  Book,
  Customer,
  ddl,
  Edition,
  editions,
  Genre,
  Imprint,
  Order,
  OrderItem,
  orders,
  Printing,
  printings
} from './test/demo-schema.ts'
import type { AnyModel, Find } from './types.ts'

// The series of books, which name their first and their latest volume among
// the volumes that they own:
const seriesTable = pgTable('series', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  firstVolumeId: integer('first_volume_id'),
  latestVolumeId: integer('latest_volume_id')
})

const volumesTable = pgTable('volumes', {
  id: serial('id').primaryKey(),
  seriesId: integer('series_id')
    .notNull()
    .references(() => seriesTable.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  secret: text('secret')
})

const seriesSchema = { seriesTable, volumesTable }

const Series = defineModel({
  schema: seriesSchema,
  table: 'seriesTable',
  relations: r => ({
    firstVolume: r.one.volumesTable({
      from: r.seriesTable.firstVolumeId,
      to: r.volumesTable.id
    }),
    latestVolume: r.one.volumesTable({
      from: r.seriesTable.latestVolumeId,
      to: r.volumesTable.id
    }),
    volumes: r.many.volumesTable({
      from: r.seriesTable.id,
      to: r.volumesTable.seriesId
    })
  }),
  ownedRelations: ['volumes']
})

const Volume = defineModel({
  schema: seriesSchema,
  table: 'volumesTable',
  properties: {
    secret: { hidden: true }
  }
})

describe('Drizzle graph saves', () => {
  let client: PGlite
  let adapter: DrizzleAdapter
  let storageDir: string
  let hono: ReturnType<typeof createHono>

  const send = async (method: string, urlPath: string, body?: unknown) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method,
        headers:
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : undefined
    }
  }

  const book = { isbn: 'isbn-emma', name: 'Emma', revision: [1, 0] }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await PGlite.create()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Book,
        Edition,
        Printing,
        Imprint,
        Genre,
        Order,
        OrderItem,
        Address,
        Customer
      },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: {
          documents: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/uploads'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
    const actions = {
      'post': true,
      'get :id': true,
      'patch :id': true,
      'delete :id': true
    } as const
    const define = (
      path: string,
      model: AnyModel,
      definition: { graph?: boolean; find?: Find } = {}
    ) =>
      defineModelController({
        path,
        model,
        authorize: true,
        graph: true,
        actions,
        ...definition
      })
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          define('books', Book, {
            find: { with: { editions: { with: { printings: true } } } }
          }),
          define('plain-books', Book, { graph: false }),
          define('orders', Order, {
            find: {
              with: {
                billingAddress: true,
                deliveryAddress: true,
                followUps: true
              }
            }
          }),
          define('customers', Customer, { find: { with: { address: true } } })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('answers 404 for saves and deletes of records that do not exist', async () => {
    const patch = { name: 'Persuasion' }
    expect((await send('PATCH', 'books/9999', patch)).status).toBe(404)
    expect((await send('PATCH', 'plain-books/9999', patch)).status).toBe(404)
    expect((await send('DELETE', 'books/9999')).status).toBe(404)
  })

  it('refuses bodies that are no objects', async () => {
    for (const body of [[book], 'Emma', null]) {
      const { status, body: error } = await send('POST', 'books', body)
      expect(status).toBe(400)
      expect(error.errors).toStrictEqual({
        '': [{ message: 'must be object', keyword: 'type' }]
      })
    }
  })

  it('refuses relations of graphs whose values have the wrong type', async () => {
    const getErrorKeys = async (urlPath: string, body: object) => {
      const { status, body: data } = await send('POST', urlPath, body)
      expect(status).toBe(400)
      return Object.keys(data.errors)
    }
    const getBookErrorKeys = (data: object) =>
      getErrorKeys('books', { ...book, ...data })
    expect(await getBookErrorKeys({ editions: 'Hardcover' })).toStrictEqual([
      'editions'
    ])
    expect(await getBookErrorKeys({ editions: ['Hardcover'] })).toStrictEqual([
      'editions/0'
    ])
    expect(await getBookErrorKeys({ genres: 'Crime' })).toStrictEqual([
      'genres'
    ])
    expect(await getBookErrorKeys({ genres: ['Crime'] })).toStrictEqual([
      'genres/0'
    ])
    // Links refer to records by their key, and create none:
    expect(
      await getBookErrorKeys({ genres: [{ name: 'Crime' }] })
    ).toStrictEqual(['genres/0'])
    expect(await getBookErrorKeys({ imprint: 'Penguin' })).toStrictEqual([
      'imprint'
    ])
    expect(await getBookErrorKeys({ imprint: {} })).toStrictEqual(['imprint'])
    expect(
      await getErrorKeys('customers', {
        email: 'reader@example.com',
        address: 'Zurich'
      })
    ).toStrictEqual(['address'])
  })

  it('refuses graph ids that appear twice', async () => {
    const { status, body } = await send('POST', 'books', {
      ...book,
      editions: [
        { '#id': 'first', 'name': 'Hardcover' },
        { '#id': 'first', 'name': 'Paperback' }
      ]
    })
    expect(status).toBe(400)
    expect(body.message).toBe(`Duplicate graph id: 'first'.`)
  })

  it('refuses links to unknown graph references', async () => {
    const { status, body } = await send('POST', 'books', {
      ...book,
      genres: [{ '#ref': 'crime' }]
    })
    expect(status).toBe(400)
    expect(body.message).toBe(`Unknown graph reference: 'crime'.`)
  })

  it('deletes all rows that a record owns', async () => {
    const { body: created } = await send('POST', 'books', {
      ...book,
      editions: [
        { name: 'Hardcover', printings: [{ name: 'First' }] },
        {
          name: 'Paperback',
          printings: [{ name: 'First' }, { name: 'Second' }]
        }
      ]
    })
    expect((await send('DELETE', `books/${created.id}`)).status).toBe(200)
    const editionIds = created.editions.map(({ id }: { id: number }) => id)
    for (const id of editionIds) {
      expect(
        await adapter.db.select().from(editions).where(eq(editions.id, id))
      ).toStrictEqual([])
      expect(
        await adapter.db
          .select()
          .from(printings)
          .where(eq(printings.editionId, id))
      ).toStrictEqual([])
    }
  })

  it('replaces and removes the owned records whose keys a record holds', async () => {
    const zurich = { city: 'Zurich', country: 'CH' }
    const { status, body: created } = await send('POST', 'orders', {
      orderNumber: 'ORD-ADDR',
      billingAddress: zurich,
      deliveryAddress: null
    })
    expect(status).toBe(201)
    expect(created.deliveryAddress).toBeNull()
    const storedId = created.billingAddress.id
    const { body: replaced } = await send('PATCH', `orders/${created.id}`, {
      billingAddress: { city: 'Basel', country: 'CH' }
    })
    expect(replaced.billingAddress).toMatchObject({ city: 'Basel' })
    expect(replaced.billingAddress.id).not.toBe(storedId)
    expect(
      await adapter.db
        .select()
        .from(addresses)
        .where(eq(addresses.id, storedId))
    ).toStrictEqual([])
  })

  it('replaces and removes the owned records that hold the key of a record', async () => {
    const { body: created } = await send('POST', 'customers', {
      email: 'editor@example.com',
      address: { city: 'Zurich', country: 'CH' }
    })
    const storedId = created.address.id
    const { body: replaced } = await send('PATCH', `customers/${created.id}`, {
      address: { city: 'Basel', country: 'CH' }
    })
    expect(replaced.address).toMatchObject({ city: 'Basel' })
    expect(replaced.address.id).not.toBe(storedId)
    const { body: removed } = await send('PATCH', `customers/${created.id}`, {
      address: null
    })
    expect(removed.address).toBeNull()
    expect(
      await adapter.db
        .select()
        .from(addresses)
        .where(eq(addresses.customerId, created.id))
    ).toStrictEqual([])
    // Without an address to remove:
    const { status, body: unchanged } = await send(
      'PATCH',
      `customers/${created.id}`,
      { address: null }
    )
    expect(status).toBe(200)
    expect(unchanged.address).toBeNull()
  })

  it('relates records by keys that change in the same save', async () => {
    const [first] = await adapter.db
      .insert(orders)
      .values({ orderNumber: 'ORD-10' })
      .returning()
    const [followUp] = await adapter.db
      .insert(orders)
      .values({ orderNumber: 'ORD-11' })
      .returning()
    const { status, body } = await send('PATCH', `orders/${first.id}`, {
      orderNumber: 'ORD-10B',
      followUps: [{ id: followUp.id }]
    })
    expect(status).toBe(200)
    expect(body.followUps).toMatchObject([
      { id: followUp.id, previousOrderNumber: 'ORD-10B' }
    ])
  })
})

describe('Drizzle graph saves of cycles', () => {
  let client: PGlite
  let hono: ReturnType<typeof createHono>

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`
      CREATE TABLE series (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        first_volume_id INTEGER,
        latest_volume_id INTEGER
      );
      CREATE TABLE volumes (
        id SERIAL PRIMARY KEY,
        series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        secret TEXT
      );
    `)
    const adapter = createDrizzleAdapter({
      models: { Series, Volume },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'series',
            model: Series,
            authorize: true,
            graph: true,
            find: { with: { volumes: true } },
            actions: { 'post': true, 'patch :id': true }
          })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
  })

  const send = async (urlPath: string, body: unknown) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    )
    return { status: response.status, body: await response.json() }
  }

  it('defers several nullable references to break their cycles', async () => {
    const { status, body } = await send('series', {
      name: 'Dune Chronicles',
      firstVolume: { '#ref': 'dune' },
      latestVolume: { '#ref': 'chapterhouse' },
      volumes: [
        { '#id': 'dune', 'name': 'Dune' },
        { '#id': 'chapterhouse', 'name': 'Chapterhouse' }
      ]
    })
    expect(status).toBe(201)
    const [dune, chapterhouse] = body.volumes
    expect(body.firstVolumeId).toBe(dune.id)
    expect(body.latestVolumeId).toBe(chapterhouse.id)
  })

  it('does not let __proto__ keys inject unstripped nested relation data on graph PATCH', async () => {
    const { status, body } = await send('series', {
      name: 'Foundation',
      volumes: [{ name: 'Foundation' }]
    })
    expect(status).toBe(201)
    const [volume] = body.volumes

    const rawPatch = await hono.fetch(
      new Request(`http://localhost/api/series/${body.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: `{"__proto__":{"volumes":[{"id":${
          volume.id
        },"name":"Tampered","secret":"leaked"}]}}`
      })
    )
    expect(rawPatch.status).toBe(200)

    const { rows } = await client.query<{
      name: string
      secret: string | null
    }>(
      'SELECT name, secret FROM volumes WHERE id = $1',
      [volume.id]
    )
    expect(rows[0]).toEqual({ name: 'Foundation', secret: null })
  })
})

describe('unchanged graph patches', () => {
  const articlesTable = pgTable('articles', {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    slug: text('slug'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    settings: jsonb('settings').$type<Record<string, any>>().notNull(),
    cover: jsonb('cover'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
  })

  const chaptersTable = pgTable('chapters', {
    id: serial('id').primaryKey(),
    articleId: integer('article_id')
      .notNull()
      .references(() => articlesTable.id, { onDelete: 'cascade' }),
    heading: text('heading').notNull(),
    meta: jsonb('meta').$type<Record<string, any>>().notNull()
  })

  const articleSchema = { articlesTable, chaptersTable }
  const hookEvents: string[] = []
  const queries: string[] = []

  const Chapter = defineModel({
    schema: articleSchema,
    table: 'chaptersTable',
    properties: {
      heading: { type: 'string', required: true, minLength: 3 },
      meta: {
        type: 'object',
        properties: {
          visible: { type: 'boolean', default: true }
        }
      }
    },
    hooks: {
      'before:update'({ items }) {
        hookEvents.push(`chapter:before:update:${items[0].id}`)
      }
    }
  })

  const Article = defineModel({
    schema: articleSchema,
    table: 'articlesTable',
    timestamps: true,
    assets: {
      cover: { storage: 'media' }
    },
    relations: r => ({
      chapters: r.many.chaptersTable({
        from: r.articlesTable.id,
        to: r.chaptersTable.articleId
      })
    }),
    ownedRelations: ['chapters'],
    properties: {
      title: { type: 'string', required: true },
      slug: { type: 'string', nullable: true },
      publishedAt: { type: 'timestamp', nullable: true },
      updatedAt: { version: true },
      settings: {
        type: 'object',
        properties: {
          scale: { type: 'number', default: 1 },
          labels: { type: 'array', default: [], items: { type: 'string' } }
        }
      },
      cover: { type: 'asset', nullable: true }
    },
    hooks: {
      'before:update'({ items }) {
        hookEvents.push(`article:before:update:${items[0].id}`)
        if ('title' in items[0]) {
          items[0].slug = String(items[0].title).toLowerCase()
        }
      },
      'after:update'({ items }) {
        hookEvents.push(`article:after:update:${items[0].id}`)
      }
    }
  })

  let client: PGlite
  let storageDir: string
  let app: Application
  let hono: ReturnType<typeof createHono>

  const send = async (
    method: string,
    urlPath: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-graph-unch-'))
    client = await PGlite.create()
    await client.exec(`
      CREATE TABLE articles (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        slug TEXT,
        published_at TIMESTAMPTZ,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        cover JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE chapters (
        id SERIAL PRIMARY KEY,
        article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
        heading TEXT NOT NULL,
        meta JSONB NOT NULL DEFAULT '{}'::jsonb
      );
    `)
    const adapter = createDrizzleAdapter({
      models: { Article, Chapter },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => queries.push(query) }
        })
    })
    app = new Application({
      config: {
        log: false,
        app: { keys: ['unchanged-graph-test-key'] },
        storages: {
          media: {
            type: 'disk',
            path: storageDir,
            public: true,
            url: 'http://localhost/media/'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'articles',
            model: Article,
            authorize: true,
            graph: true,
            find: {
              with: {
                chapters: { orderBy: { id: 'asc' } }
              }
            },
            actions: { 'get :id': true, 'patch :id': true }
          })
        ]
      })
    )
  })

  beforeEach(async () => {
    hookEvents.length = 0
    queries.length = 0
    await client.exec('TRUNCATE chapters, articles RESTART IDENTITY CASCADE')
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  async function seedArticle({
    chapters = [{ heading: 'Intro', meta: {} }]
  }: {
    chapters?: { heading: string; meta: Record<string, any> }[]
  } = {}) {
    const storage = app.getStorage('media')!
    const storedFile = await storage.addFile(
      AssetFile.create({
        name: 'cover.png',
        type: 'image/png',
        data: Buffer.from('png')
      }),
      Buffer.from('png')
    )
    const { url: _url, signature: _sig, ...dbFile } = storedFile
    const oldTs = '2025-01-15T10:00:00.000Z'
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO articles
         (title, slug, published_at, settings, cover, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        'Alpha',
        'alpha',
        oldTs,
        JSON.stringify({}),
        JSON.stringify(dbFile),
        oldTs,
        oldTs
      ]
    )
    const articleId = rows[0].id
    for (const ch of chapters) {
      await client.query(
        `INSERT INTO chapters (article_id, heading, meta) VALUES ($1, $2, $3)`,
        [articleId, ch.heading, JSON.stringify(ch.meta)]
      )
    }
    return { articleId, oldTs, dbFile }
  }

  it('skips validation, hooks, and updates for unchanged nested defaults, dates, and files', async () => {
    const { articleId, oldTs } = await seedArticle()
    const loaded = await send('GET', `articles/${articleId}`)
    expect(loaded.status).toBe(200)

    queries.length = 0
    hookEvents.length = 0
    const res = await send('PATCH', `articles/${articleId}`, loaded.body)
    expect(res.status).toBe(200)
    expect(hookEvents).toEqual([])
    expect(queries.filter(q => /^\s*update\b/i.test(q))).toEqual([])

    const { rows } = await client.query<{
      settings: Record<string, any>
      updated_at: Date
    }>('SELECT settings, updated_at FROM articles WHERE id = $1', [articleId])
    expect(rows[0].settings).toEqual({})
    expect(rows[0].updated_at.toISOString()).toBe(oldTs)
  })

  it('writes only the changed column plus hook-set columns and nextVersion without filling untouched defaults', async () => {
    const { articleId } = await seedArticle()
    const loaded = await send('GET', `articles/${articleId}`)
    const version = loaded.headers.get('Dito-Record-Version')!

    const res = await send(
      'PATCH',
      `articles/${articleId}`,
      { ...loaded.body, title: 'Beta' },
      { 'Dito-Record-Version': version }
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Dito-Record-Version')).not.toBe(version)

    const { rows } = await client.query<{
      title: string
      slug: string
      settings: Record<string, any>
    }>('SELECT title, slug, settings FROM articles WHERE id = $1', [articleId])
    expect(rows[0]).toEqual({ title: 'Beta', slug: 'beta', settings: {} })
  })

  it('lets an unchanged invalid child pass while rejecting a changed invalid child and deleting removed ones', async () => {
    // 'x' violates `minLength: 3` on Chapter.heading:
    const { articleId } = await seedArticle({
      chapters: [
        { heading: 'x', meta: {} },
        { heading: 'Keep', meta: {} },
        { heading: 'Remove', meta: {} }
      ]
    })
    const loaded = await send('GET', `articles/${articleId}`)
    const [invalidChild, keepChild] = loaded.body.chapters

    // Unchanged invalid child does not block parent edit, child edit or delete:
    const ok = await send('PATCH', `articles/${articleId}`, {
      ...loaded.body,
      title: 'Updated',
      chapters: [invalidChild, { ...keepChild, heading: 'Kept' }]
    })
    expect(ok.status).toBe(200)
    const { rows: afterOk } = await client.query<{ heading: string }>(
      'SELECT heading FROM chapters WHERE article_id = $1 ORDER BY id',
      [articleId]
    )
    expect(afterOk.map(r => r.heading)).toEqual(['x', 'Kept'])

    // Changing the invalid child to another invalid value fails validation:
    const bad = await send('PATCH', `articles/${articleId}`, {
      ...ok.body,
      chapters: [{ ...invalidChild, heading: 'y' }, ok.body.chapters[1]]
    })
    expect(bad.status).toBe(400)
  })

  it('writes only the version and runs root hooks on unchanged saves with Dito-Record-Version', async () => {
    const { articleId, oldTs } = await seedArticle()
    const loaded = await send('GET', `articles/${articleId}`)
    const version = loaded.headers.get('Dito-Record-Version')!

    queries.length = 0
    hookEvents.length = 0
    const res = await send('PATCH', `articles/${articleId}`, loaded.body, {
      'Dito-Record-Version': version
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('Dito-Record-Version')).not.toBe(version)
    expect(hookEvents).toEqual([
      `article:before:update:${articleId}`,
      `article:after:update:${articleId}`
    ])
    const updates = queries.filter(q => /^\s*update\b/i.test(q))
    expect(updates).toHaveLength(1)
    expect(updates[0]).toContain('"articles"')

    const { rows: articleRows } = await client.query<{
      settings: Record<string, any>
      updated_at: Date
    }>('SELECT settings, updated_at FROM articles WHERE id = $1', [articleId])
    expect(articleRows[0].settings).toEqual({})
    expect(articleRows[0].updated_at.toISOString()).not.toBe(oldTs)

    const { rows: chapterRows } = await client.query<{
      meta: Record<string, any>
    }>('SELECT meta FROM chapters WHERE article_id = $1', [articleId])
    expect(chapterRows[0].meta).toEqual({})
  })

  it('does not treat a date-only string as equal to a UTC midnight timestamp', async () => {
    const { articleId } = await seedArticle()
    await client.query(
      'UPDATE articles SET published_at = $1 WHERE id = $2',
      ['2025-01-15T00:00:00.000Z', articleId]
    )
    const loaded = await send('GET', `articles/${articleId}`)

    hookEvents.length = 0
    const res = await send('PATCH', `articles/${articleId}`, {
      ...loaded.body,
      publishedAt: '2025-01-15'
    })
    expect(res.status).toBe(200)
    expect(hookEvents).toEqual([
      `article:before:update:${articleId}`,
      `article:after:update:${articleId}`
    ])
  })

  it('still refuses forged or unsigned files that differ from the stored file', async () => {
    const { articleId, dbFile } = await seedArticle()
    const loaded = await send('GET', `articles/${articleId}`)

    for (const forged of [
      { ...dbFile, key: 'zz-other-key.png' },
      { ...dbFile, name: 'tampered.png' }
    ]) {
      const res = await send('PATCH', `articles/${articleId}`, {
        ...loaded.body,
        cover: forged
      })
      expect(res.status).toBe(400)
    }
  })
})

describe('single through relation saves', () => {
  const membersTable = pgTable('members', {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1)
  })

  const plansTable = pgTable('plans', {
    id: serial('id').primaryKey(),
    name: text('name').notNull()
  })

  const memberPlansTable = pgTable('member_plans', {
    memberId: integer('member_id')
      .notNull()
      .unique()
      .references(() => membersTable.id, { onDelete: 'cascade' }),
    planId: integer('plan_id')
      .notNull()
      .references(() => plansTable.id, { onDelete: 'cascade' })
  })

  const schema = { membersTable, plansTable, memberPlansTable }

  const Plan = defineModel({
    schema,
    table: 'plansTable',
    properties: {
      name: { type: 'string', required: true }
    }
  })

  const Member = defineModel({
    schema,
    table: 'membersTable',
    relations: r => ({
      plan: r.one.plansTable({
        from: r.membersTable.id.through(r.memberPlansTable.memberId),
        to: r.plansTable.id.through(r.memberPlansTable.planId)
      })
    }),
    properties: {
      name: { type: 'string', required: true },
      version: { type: 'integer', version: true }
    }
  })

  const queries: string[] = []
  let client: PGlite
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>

  const send = async (
    method: string,
    urlPath: string,
    body?: unknown,
    version?: string | null
  ) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(version ? { 'Dito-Record-Version': version } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      version: response.headers.get('Dito-Record-Version'),
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`
      CREATE TABLE members (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE plans (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE member_plans (
        member_id INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
        plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE
      );
    `)
    adapter = createDrizzleAdapter({
      models: { Member, Plan },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => queries.push(query) }
        })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'members',
            model: Member,
            authorize: true,
            graph: true,
            delta: true,
            find: { with: { plan: true } },
            actions: {
              'get :id': true,
              'post': true,
              'patch :id': true,
              'delete :id': true
            }
          }),
          defineModelController({
            path: 'plans',
            model: Plan,
            authorize: true,
            actions: { get: true, post: true }
          })
        ]
      })
    )
  })

  beforeEach(async () => {
    queries.length = 0
    await client.exec(
      'TRUNCATE member_plans, members, plans RESTART IDENTITY CASCADE'
    )
  })

  afterAll(async () => {
    await client.close()
  })

  async function seedPlans() {
    const a = (await send('POST', 'plans', { name: 'Basic' })).body
    const b = (await send('POST', 'plans', { name: 'Pro' })).body
    return { a, b }
  }

  function linkWrites() {
    return queries.filter(
      q => (
        /\bmember_plans\b/i.test(q) &&
        /^\s*(insert|update|delete)\b/i.test(q)
      )
    )
  }

  for (const mode of ['whole', 'delta'] as const) {
    it(`links, keeps, replaces, unlinks, and leaves untouched a single through relation (${
      mode
    })`, async () => {
      const { a, b } = await seedPlans()
      const created = await send('POST', 'members', {
        name: 'Ada',
        plan: null
      })
      expect(created.status).toBe(201)
      expect(created.body.plan).toBeNull()
      const { id } = created.body
      let currentVersion = created.version

      const patch = async (data: Record<string, unknown>) => {
        const res = await send(
          'PATCH',
          `members/${id}`,
          mode === 'delta'
            ? { '#delta': true, ...data }
            : { name: 'Ada', ...data },
          mode === 'delta' ? currentVersion : undefined
        )
        if (res.version) currentVersion = res.version
        return res
      }

      // 1. Link to plan A:
      const linked = await patch({ plan: { id: a.id } })
      expect(linked.status).toBe(200)
      expect(linked.body.plan).toEqual({ id: a.id, name: 'Basic' })

      // 2. Sending the same record writes nothing to the link table:
      queries.length = 0
      const same = await patch({ plan: { id: a.id, name: 'Basic' } })
      expect(same.status).toBe(200)
      expect(same.body.plan).toEqual({ id: a.id, name: 'Basic' })
      expect(linkWrites()).toEqual([])

      // 3. Leaving the relation out changes nothing:
      queries.length = 0
      const omitted = await patch({ name: 'Ada Lovelace' })
      expect(omitted.status).toBe(200)
      expect(omitted.body.plan).toEqual({ id: a.id, name: 'Basic' })
      expect(linkWrites()).toEqual([])

      // 4. Replacing with plan B updates the link without deleting plan A:
      const replaced = await patch({ plan: { id: b.id } })
      expect(replaced.status).toBe(200)
      expect(replaced.body.plan).toEqual({ id: b.id, name: 'Pro' })
      const plansAfterReplace = await send('GET', 'plans')
      expect(plansAfterReplace.body).toEqual([a, b])

      // 5. Setting to null removes the link without deleting plan B:
      const unlinked = await patch({ plan: null })
      expect(unlinked.status).toBe(200)
      expect(unlinked.body.plan).toBeNull()
      const plansAfterUnlink = await send('GET', 'plans')
      expect(plansAfterUnlink.body).toEqual([a, b])

      // 6. Setting null again writes nothing to the link table:
      queries.length = 0
      const stillNull = await patch({ plan: null })
      expect(stillNull.status).toBe(200)
      expect(stillNull.body.plan).toBeNull()
      expect(linkWrites()).toEqual([])
    })
  }

  it('creates with a linked plan, deletes only the link with parent, and rejects invalid shapes', async () => {
    const { a, b } = await seedPlans()
    const created = await send('POST', 'members', {
      name: 'Grace',
      plan: { id: a.id }
    })
    expect(created.status).toBe(201)
    expect(created.body.plan).toEqual({ id: a.id, name: 'Basic' })

    // Invalid values (list, primitive, object without id) fail with 400:
    for (const bad of [[{ id: a.id }], 'bad', {}]) {
      const res = await send('PATCH', `members/${created.body.id}`, {
        plan: bad
      })
      expect(res.status).toBe(400)
    }

    // Deleting the member deletes the link row, never the plan:
    const del = await send('DELETE', `members/${created.body.id}`)
    expect(del.status).toBe(200)
    const plansAfterDelete = await send('GET', 'plans')
    expect(plansAfterDelete.body).toEqual([a, b])
  })

  it('inserts an inline related record with insertRelated on a single through relation', async () => {
    const { insertRecord } = await import('./save.ts')
    const memberId = await insertRecord(
      adapter,
      adapter.db,
      Member,
      { name: 'Linus', plan: { name: 'Enterprise' } },
      { graph: true, fromClient: false, insertRelated: true }
    )
    const loaded = await send('GET', `members/${memberId}`)
    expect(loaded.status).toBe(200)
    expect(loaded.body.plan).toMatchObject({ name: 'Enterprise' })
  })
})
