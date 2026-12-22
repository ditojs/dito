import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { jsonb, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application, AssetFile } from '@ditojs/app'
import { createApi, createHono, HttpError } from '@ditojs/server'
import {
  createDrizzleAdapter,
  defineModel,
  defineModelController,
  deleteRecord,
  fetchRecord,
  fetchRecords,
  insertRecord,
  patchRecord,
  validateRecord
} from './index.ts'
import { findMany } from './loader.ts'
import { ddl, schema } from './test/demo-schema.ts'

describe('Record functions', () => {
  let client: PGlite
  let storageDir: string
  let app: Application
  let adapter: ReturnType<typeof createDrizzleAdapter>
  let hookCalls: string[]
  let hookInputs: {
    hook: string
    itemHasRelations: boolean
    inputs: Record<string, any>[] | undefined
  }[]

  const Imprint = defineModel({
    schema,
    table: 'imprints'
  })

  const Edition = defineModel({
    schema,
    table: 'editions',
    relations: r => ({
      book: r.one.books({
        from: r.editions.bookId,
        to: r.books.id
      })
    }),
    properties: {
      name: { required: true }
    }
  })

  const Book = defineModel({
    schema,
    table: 'books',
    timestamps: true,
    assets: {
      'documents/*': { storage: 'covers' }
    },
    relations: r => ({
      imprint: r.one.imprints({
        from: r.books.imprintId,
        to: r.imprints.id
      }),
      editions: r.many.editions({
        from: r.books.id,
        to: r.editions.bookId
      })
    }),
    ownedRelations: ['editions'],
    properties: {
      name: { required: true },
      internalNote: { hidden: true },
      updatedAt: { version: true },
      nameLength: {
        sql: t => sql<number>`length(${t.name})`
      },
      label: {
        depends: ['name'],
        get: row => `Book: ${row.name}`
      }
    },
    shapes: {
      summary: {
        properties: { id: true, name: true },
        orderBy: { name: 'asc' }
      },
      detail: {
        properties: {
          id: true,
          name: true,
          slug: true,
          published: true,
          documents: true,
          nameLength: true,
          label: true
        },
        with: {
          editions: {
            properties: { id: true, name: true },
            orderBy: { id: 'asc' }
          }
        }
      }
    },
    validate({ data, options }) {
      if (options.graph && data.published && !(data.editions?.length > 0)) {
        return ['has no editions']
      }
    },
    hooks: {
      'before:insert'({ items, inputs }) {
        hookCalls.push(`before:insert:${items[0].name}`)
        hookInputs.push({
          hook: 'before:insert',
          itemHasRelations: 'imprint' in items[0] || 'editions' in items[0],
          inputs
        })
        if (!items[0].internalNote && inputs?.[0]?.imprint?.name) {
          items[0].internalNote = inputs[0].imprint.name
        }
      },
      'after:insert'({ items, inputs }) {
        hookInputs.push({
          hook: 'after:insert',
          itemHasRelations: 'imprint' in items[0] || 'editions' in items[0],
          inputs
        })
      },
      'before:update'({ items, inputs }) {
        hookCalls.push(`before:update:${items[0].id}`)
        hookInputs.push({
          hook: 'before:update',
          itemHasRelations: 'imprint' in items[0] || 'editions' in items[0],
          inputs
        })
      },
      'after:update'({ items, inputs }) {
        hookInputs.push({
          hook: 'after:update',
          itemHasRelations: 'imprint' in items[0] || 'editions' in items[0],
          inputs
        })
      },
      'before:delete'({ items, inputs }) {
        hookCalls.push(`before:delete:${items[0].id}`)
        hookInputs.push({
          hook: 'before:delete',
          itemHasRelations: 'imprint' in items[0] || 'editions' in items[0],
          inputs
        })
      }
    }
  })

  const Asset = defineModel({ schema, table: 'assets' })

  const Unregistered = defineModel({
    schema,
    table: 'genres'
  })

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-records-'))
    client = await PGlite.create()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Book, Edition, Imprint, Asset },
      assets: { model: Asset },
      deleteExpiredRecordsEvery: false,
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: {
        log: false,
        app: { keys: ['records-test-key'] },
        storages: {
          covers: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/covers/'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  beforeEach(async () => {
    hookCalls = []
    hookInputs = []
    await client.exec(
      'TRUNCATE editions, books, imprints, assets RESTART IDENTITY CASCADE'
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('inserts, fetches, patches, validates, and deletes records with hooks and assets', async () => {
    const file = AssetFile.create({
      name: 'guide.txt',
      type: 'text/plain',
      data: Buffer.from('hello')
    })

    const id = await insertRecord(Book, {
      isbn: 'isbn-1',
      name: 'Dune',
      slug: 'dune',
      revision: [1, 0],
      internalNote: 'server-only',
      documents: [file],
      editions: [{ name: 'Hardcover' }]
    })
    expect(id).toBe(1)
    expect(hookCalls).toEqual(['before:insert:Dune'])

    // `fromClient: false` writes hidden columns; `fetchRecord` omits hidden
    // columns unless selected explicitly:
    const raw = await fetchRecord(Book, id, {
      properties: {
        id: true,
        internalNote: true,
        createdAt: true,
        updatedAt: true,
        documents: true
      }
    })
    expect(raw.internalNote).toBe('server-only')
    expect(raw.createdAt).toBeInstanceOf(Date)
    expect(raw.documents).toHaveLength(1)
    const assetKey = raw.documents[0].key
    expect(await adapter.assets!.getCount(adapter.db, assetKey)).toBe(1)

    const defaultRow = await fetchRecord(Book, id)
    expect(defaultRow.internalNote).toBeUndefined()

    // Named shape loading:
    const detail = await fetchRecord(Book, id, 'detail')
    expect(detail).toMatchObject({
      id,
      name: 'Dune',
      slug: 'dune',
      published: false,
      editions: [{ name: 'Hardcover' }]
    })
    expect(detail.internalNote).toBeUndefined()

    // `fetchRecord` throws 404 on unknown id:
    await expect(fetchRecord(Book, 9999)).rejects.toMatchObject({ status: 404 })

    // `fetchRecords` returns matching list with shape:
    await insertRecord(Book, {
      isbn: 'isbn-2',
      name: 'Arrival',
      slug: 'arrival',
      revision: [1, 0]
    })
    const list = await fetchRecords(Book, 'summary')
    expect(list.map(row => row.name)).toEqual(['Arrival', 'Dune'])

    // `patchRecord` runs hooks, updates timestamps, and throws 404 on miss:
    const beforeUpdate = raw.updatedAt
    await patchRecord(Book, id, { name: 'Dune Messiah' })
    expect(hookCalls).toContain(`before:update:${id}`)
    const updated = await fetchRecord(Book, id, 'detail')
    expect(updated.name).toBe('Dune Messiah')
    const updatedRaw = await fetchRecord(Book, id)
    expect(updatedRaw.updatedAt.getTime()).toBeGreaterThanOrEqual(
      beforeUpdate.getTime()
    )
    await expect(
      patchRecord(Book, 9999, { name: 'Nope' })
    ).rejects.toMatchObject({
      status: 404
    })

    // `validateRecord` validates full graphs including already-stored assets:
    await expect(
      validateRecord(Book, { ...updated, published: true }, { patch: true })
    ).resolves.toBeTruthy()
    await expect(
      validateRecord(
        Book,
        { ...updated, published: true, editions: [] },
        { patch: true }
      )
    ).rejects.toMatchObject({
      status: 400,
      type: 'ModelValidation'
    })

    // `deleteRecord` removes owned children, runs hooks, releases assets, 404s:
    expect(await deleteRecord(Book, id)).toBe(1)
    expect(hookCalls).toContain(`before:delete:${id}`)
    expect(await adapter.assets!.getCount(adapter.db, assetKey)).toBe(0)
    await expect(fetchRecord(Book, id)).rejects.toMatchObject({ status: 404 })
    await expect(deleteRecord(Book, id)).rejects.toMatchObject({ status: 404 })
  })

  it('throws on unregistered models', async () => {
    await expect(fetchRecord(Unregistered, 1)).rejects.toThrow(
      /registered with an adapter/
    )
    await expect(fetchRecords(Unregistered)).rejects.toThrow(
      /registered with an adapter/
    )
    await expect(
      insertRecord(Unregistered, { name: 'Sci-Fi' })
    ).rejects.toThrow(/registered with an adapter/)
    await expect(
      patchRecord(Unregistered, 1, { name: 'Sci-Fi' })
    ).rejects.toThrow(/registered with an adapter/)
    await expect(deleteRecord(Unregistered, 1)).rejects.toThrow(
      /registered with an adapter/
    )
    await expect(
      validateRecord(Unregistered, { name: 'Sci-Fi' })
    ).rejects.toThrow(/registered with an adapter/)
  })

  it('joins the current request transaction by default and honors explicit database', async () => {
    const id = await insertRecord(Book, {
      isbn: 'isbn-tx',
      name: 'Original',
      slug: 'original',
      revision: [1, 0]
    })

    const books = defineModelController({
      path: 'books',
      model: Book,
      authorize: true,
      actions: {
        'post :id/fail': async ({ id }) => {
          await patchRecord(Book, id, { name: 'Rolled Back' })
          const inside = await fetchRecord(Book, id, 'summary')
          expect(inside.name).toBe('Rolled Back')
          throw new HttpError(400, 'abort transaction')
        },
        'post :id/commit': async ({ id }) => {
          await patchRecord(Book, id, { name: 'Committed' })
          return fetchRecord(Book, id, 'summary')
        }
      }
    })

    const hono = createHono({ csrf: false })
    hono.route('/api', createApi({ controllers: [books] }))

    // Default database joins the action's transaction and rolls back on error:
    const failed = await hono.request(`/api/books/${id}/fail`, {
      method: 'POST'
    })
    expect(failed.status).toBe(400)
    expect((await fetchRecord(Book, id, 'summary')).name).toBe('Original')

    // Committed transaction persists:
    const committed = await hono.request(`/api/books/${id}/commit`, {
      method: 'POST'
    })
    expect(committed.status).toBe(200)
    expect(await committed.json()).toEqual({ id, name: 'Committed' })

    // Explicit `{ database: tx }` joins a manual `db.transaction()` outside a
    // request and rolls back when it throws:
    await expect(
      adapter.db.transaction(async (tx: any) => {
        await patchRecord(Book, id, { name: 'Manual Tx' }, { database: tx })
        const inside = await fetchRecord(Book, id, 'summary', { database: tx })
        expect(inside.name).toBe('Manual Tx')
        throw new Error('rollback manual tx')
      })
    ).rejects.toThrow('rollback manual tx')
    expect((await fetchRecord(Book, id, 'summary')).name).toBe('Committed')
  })

  it('passes incoming node inputs with relations to insert and update hooks', async () => {
    const imprintId = await insertRecord(Imprint, { name: 'Orbit' })
    const books = defineModelController({
      path: 'books',
      model: Book,
      graph: true,
      authorize: true,
      actions: {
        'post': true,
        'patch :id': true
      }
    })
    const hono = createHono({ csrf: false })
    hono.route('/api', createApi({ controllers: [books] }))

    // Programmatic insertRecord passes relations in `inputs`, keeps `items`
    // column-only, and lets `before:insert` derive columns from `inputs`:
    const id = await insertRecord(Book, {
      isbn: 'isbn-inputs-1',
      name: 'Foundation',
      slug: 'foundation',
      revision: [1, 0],
      imprint: { id: imprintId, name: 'Orbit' },
      editions: [{ name: 'Hardcover' }]
    })
    expect(hookInputs.map(e => e.hook)).toEqual([
      'before:insert',
      'after:insert'
    ])
    for (const event of hookInputs) {
      expect(event.itemHasRelations).toBe(false)
      expect(event.inputs?.[0].imprint).toEqual({
        id: imprintId,
        name: 'Orbit'
      })
      expect(event.inputs?.[0].editions).toEqual([{ name: 'Hardcover' }])
    }
    const stored = await fetchRecord(Book, id, {
      properties: { id: true, internalNote: true }
    })
    expect(stored.internalNote).toBe('Orbit')

    // Programmatic patchRecord passes relations in `inputs` on update hooks:
    hookInputs = []
    await patchRecord(Book, id, {
      name: 'Foundation 2',
      editions: [{ name: 'Paperback' }]
    })
    expect(hookInputs.map(e => e.hook)).toEqual([
      'before:update',
      'after:update'
    ])
    expect(hookInputs[0].itemHasRelations).toBe(false)
    for (const event of hookInputs) {
      expect(event.inputs?.[0].editions).toEqual([{ name: 'Paperback' }])
    }

    // HTTP POST and PATCH also expose `inputs` with relations:
    hookInputs = []
    const posted = await hono.request('/api/books', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        isbn: 'isbn-inputs-2',
        name: 'Hyperion',
        slug: 'hyperion',
        revision: [1, 0],
        imprint: { id: imprintId, name: 'Orbit' },
        editions: [{ name: 'First' }]
      })
    })
    expect(posted.status).toBe(201)
    const { id: httpId } = await posted.json()
    expect(hookInputs.map(e => e.hook)).toEqual([
      'before:insert',
      'after:insert'
    ])
    expect(hookInputs[0].inputs?.[0].imprint).toEqual({
      id: imprintId,
      name: 'Orbit'
    })
    const httpStored = await fetchRecord(Book, httpId, {
      properties: { id: true, internalNote: true }
    })
    expect(httpStored.internalNote).toBe('Orbit')

    // HTTP PATCH also exposes `inputs` with relations:
    hookInputs = []
    const patched = await hono.request(`/api/books/${httpId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Hyperion 2',
        editions: [{ name: 'Second' }]
      })
    })
    expect(patched.status).toBe(200)
    expect(hookInputs.map(e => e.hook)).toEqual([
      'before:update',
      'after:update'
    ])
    expect(hookInputs[0].itemHasRelations).toBe(false)
    expect(hookInputs[0].inputs?.[0].editions).toEqual([{ name: 'Second' }])
    expect(hookInputs[1].inputs?.[0].editions).toEqual([{ name: 'Second' }])

    // Delete hooks do not receive `inputs`:
    hookInputs = []
    await deleteRecord(Book, id)
    expect(hookInputs).toHaveLength(1)
    expect(hookInputs[0]).toMatchObject({
      hook: 'before:delete',
      inputs: undefined
    })
  })

  it('supports limit and offset in fetchRecords and range in findMany', async () => {
    for (const [index, name] of ['Alpha', 'Beta', 'Gamma', 'Delta'].entries()) {
      await insertRecord(Book, {
        isbn: `isbn-page-${index}`,
        name,
        slug: name.toLowerCase(),
        revision: [1, 0]
      })
    }
    // `summary` orders by `name` ascending: Alpha, Beta, Delta, Gamma
    expect(
      (await fetchRecords(Book, 'summary', { limit: 2 })).map(row => row.name)
    ).toEqual(['Alpha', 'Beta'])
    expect(
      (await fetchRecords(Book, 'summary', { offset: 2 })).map(row => row.name)
    ).toEqual(['Delta', 'Gamma'])
    expect(
      (await fetchRecords(Book, 'summary', { limit: 2, offset: 1 })).map(
        row => row.name
      )
    ).toEqual(['Beta', 'Delta'])
    expect(await fetchRecords(Book, 'summary', { limit: 0 })).toEqual([])

    const ranged = (await findMany(adapter.db, Book, {
      shape: 'summary',
      range: [1, 2],
      maxRows: Infinity
    })) as { results: Record<string, any>[]; total: number }
    expect(ranged.total).toBe(4)
    expect(ranged.results.map(row => row.name)).toEqual(['Beta', 'Delta'])

    // Custom `shape.query` supports limit, offset, and range too:
    const queryShape = {
      orderBy: { name: 'asc' as const },
      query: (db: any) => db.select().from(schema.books)
    }
    expect(
      (await fetchRecords(Book, queryShape, { limit: 2 })).map(row => row.name)
    ).toEqual(['Alpha', 'Beta'])
    expect(
      (await fetchRecords(Book, queryShape, { offset: 2 })).map(row => row.name)
    ).toEqual(['Delta', 'Gamma'])
    expect(
      (await fetchRecords(Book, queryShape, { limit: 1, offset: 1 })).map(
        row => row.name
      )
    ).toEqual(['Beta'])
    expect(await fetchRecords(Book, queryShape, { limit: 0 })).toEqual([])
    const queryRanged = (await findMany(adapter.db, Book, {
      shape: queryShape,
      range: [2, 3],
      maxRows: Infinity
    })) as { results: Record<string, any>[]; total: number }
    expect(queryRanged.total).toBe(4)
    expect(queryRanged.results.map(row => row.name)).toEqual(['Delta', 'Gamma'])

    // Validation errors:
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [0, 1],
        limit: 1,
        maxRows: Infinity
      })
    ).rejects.toThrow('Unable to combine `range` with `limit` or `offset`.')
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [0, 1],
        offset: 1,
        maxRows: Infinity
      })
    ).rejects.toThrow('Unable to combine `range` with `limit` or `offset`.')
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [-1, 1],
        maxRows: Infinity
      })
    ).rejects.toThrow(/Invalid `range`/)
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [2, 1],
        maxRows: Infinity
      })
    ).rejects.toThrow(/Invalid `range`/)
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [0.5, 1],
        maxRows: Infinity
      })
    ).rejects.toThrow(/Invalid `range`/)
    await expect(
      findMany(adapter.db, Book, {
        shape: 'summary',
        range: [0, 1.5],
        maxRows: Infinity
      })
    ).rejects.toThrow(/Invalid `range`/)
    await expect(fetchRecords(Book, 'summary', { limit: -1 })).rejects.toThrow(
      /Invalid `limit`/
    )
    await expect(fetchRecords(Book, 'summary', { limit: 1.5 })).rejects.toThrow(
      /Invalid `limit`/
    )
    await expect(fetchRecords(Book, 'summary', { offset: -1 })).rejects.toThrow(
      /Invalid `offset`/
    )
    await expect(
      fetchRecords(Book, 'summary', { offset: 1.5 })
    ).rejects.toThrow(/Invalid `offset`/)
    await expect(
      findMany(adapter.db, Book, { limit: 3, maxRows: 2 })
    ).rejects.toMatchObject({
      status: 400,
      message: 'Unable to list more than 2 rows.'
    })
  })

  it('ignores undefined relation keys on insertRecord() and patchRecord()', async () => {
    const id = await insertRecord(Book, {
      isbn: 'isbn-undef-rel',
      name: 'Solaris',
      slug: 'solaris',
      revision: [1, 0],
      imprint: undefined,
      editions: undefined
    })
    await patchRecord(Book, id, {
      editions: [{ name: 'First' }]
    })
    await patchRecord(Book, id, {
      name: 'Solaris Revised',
      imprint: undefined,
      editions: undefined
    })
    const loaded = await fetchRecord(Book, id, 'detail')
    expect(loaded.name).toBe('Solaris Revised')
    expect(loaded.editions).toHaveLength(1)
    expect(loaded.editions[0].name).toBe('First')
  })

  it('accepts both find and { find } in controller authorize fetchRecord()', async () => {
    const id = await insertRecord(Book, {
      isbn: 'isbn-auth-find',
      name: 'Authorized Book',
      slug: 'authorized-book',
      internalNote: 'auth-secret',
      revision: [1, 0]
    })
    let directRow: Record<string, any> | undefined
    let wrappedRow: Record<string, any> | undefined
    const books = defineModelController({
      path: 'books',
      model: Book,
      actions: {
        'get :id': {
          authorize: async ({ fetchRecord }) => {
            directRow = await fetchRecord('summary')
            wrappedRow = await fetchRecord({
              find: { properties: { id: true, internalNote: true } }
            })
            return wrappedRow?.internalNote === 'auth-secret'
          }
        }
      }
    })
    const hono = createHono({ csrf: false })
    hono.route('/api', createApi({ controllers: [books] }))
    const res = await hono.request(`/api/books/${id}`)
    expect(res.status).toBe(200)
    expect(directRow).toEqual({ id, name: 'Authorized Book' })
    expect(wrappedRow).toEqual({ id, internalNote: 'auth-secret' })
  })

  it('trusts stored assets with old URLs in validateRecord without weakening saves', async () => {
    const privateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-priv-'))
    const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-pub-'))
    const localClient = await PGlite.create()
    try {
      const itemsTable = pgTable('items', {
        id: serial('id').primaryKey(),
        name: text('name').notNull(),
        documents: jsonb('documents').$type<any[]>().notNull().default([]),
        cover: jsonb('cover'),
        embedded: jsonb('embedded')
      })
      const localSchema = { itemsTable, assets: schema.assets }
      await localClient.exec(`
        ${ddl}
        CREATE TABLE items (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          documents JSONB NOT NULL DEFAULT '[]'::jsonb,
          cover JSONB,
          embedded JSONB
        );
      `)
      const Attachment = defineModel({
        schema: localSchema,
        table: 'itemsTable',
        assets: {
          'documents/*': { storage: 'publicFiles' }
        },
        properties: {
          documents: {
            type: 'array',
            items: { type: 'asset' },
            nullable: true
          }
        }
      })
      const StoredItem = defineModel({
        schema: localSchema,
        table: 'itemsTable',
        assets: {
          'documents/*': { storage: 'privateFiles' },
          'cover': { storage: 'publicFiles' }
        },
        properties: {
          name: { required: true },
          documents: {
            type: 'array',
            items: { type: 'asset' },
            nullable: true
          },
          cover: { type: 'asset', nullable: true },
          embedded: { type: 'Attachment', nullable: true }
        }
      })
      const LocalAsset = defineModel({ schema: localSchema, table: 'assets' })
      const localAdapter = createDrizzleAdapter({
        models: { Item: StoredItem, Attachment, Asset: LocalAsset },
        assets: { model: LocalAsset },
        deleteExpiredRecordsEvery: false,
        database: relations => drizzle({ client: localClient, relations })
      })
      const localApp = new Application({
        config: {
          log: false,
          app: { keys: ['validate-stored-assets-key'] },
          storages: {
            privateFiles: {
              type: 'disk',
              path: privateDir,
              public: false
            },
            publicFiles: {
              type: 'disk',
              path: publicDir,
              public: true,
              url: 'http://localhost/public/'
            }
          }
        },
        adapters: { main: localAdapter }
      })
      await localApp.setup()

      const oldPrivateFile = {
        key: 'ab-old-private.pdf',
        name: 'old.pdf',
        type: 'application/pdf',
        size: 12,
        url: 'https://legacy.example.com/private/old.pdf'
      }
      const oldPublicFile = {
        key: 'cd-old-public.png',
        name: 'cover.png',
        type: 'image/png',
        size: 34,
        url: 'https://legacy.example.com/public/cover.png'
      }
      const { rows } = await localClient.query<{ id: number }>(
        `INSERT INTO items (name, documents, cover)
         VALUES ($1, $2, $3) RETURNING id`,
        [
          'Legacy Item',
          JSON.stringify([oldPrivateFile]),
          JSON.stringify(oldPublicFile)
        ]
      )
      const loaded = await fetchRecord(StoredItem, rows[0].id)

      // 1. Stored record with old URLs on private and public storage validates:
      await expect(
        validateRecord(StoredItem, loaded, { patch: true })
      ).resolves.toBeTruthy()

      // 2. Server-side save with foreign URL inside model-typed JSON is still
      //    refused when not in `allowedImports`:
      await expect(
        insertRecord(StoredItem, {
          name: 'Nested Foreign',
          embedded: {
            name: 'Inner',
            documents: [
              {
                key: 'ef-foreign.txt',
                name: 'foreign.txt',
                type: 'text/plain',
                size: 5,
                url: 'https://blocked.example.com/foreign.txt'
              }
            ]
          }
        })
      ).rejects.toThrow(/Invalid asset signature/)

      // 3. Client PATCH with missing or forged signature is still refused:
      const controller = defineModelController({
        path: 'items',
        model: StoredItem,
        authorize: true,
        actions: { 'patch :id': true }
      })
      const hono = createHono({ csrf: false })
      hono.route('/api', createApi({ controllers: [controller] }))
      for (const file of [
        { key: 'gh-unsigned.png', name: 'a.png', type: 'image/png', size: 10 },
        {
          key: 'gh-forged.png',
          name: 'a.png',
          type: 'image/png',
          size: 10,
          signature: '0'.repeat(64)
        }
      ]) {
        const res = await hono.request(`/api/items/${rows[0].id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cover: file })
        })
        expect(res.status).toBe(400)
      }
    } finally {
      await localClient.close()
      await fs.rm(privateDir, { recursive: true, force: true })
      await fs.rm(publicDir, { recursive: true, force: true })
    }
  })
})
