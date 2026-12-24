import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineListAction, defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import {
  Address,
  assets,
  Customer,
  ddl,
  Genre,
  genres,
  Imprint,
  imprints,
  Printing,
  Book,
  books,
  Edition,
  hookLog,
  OrderItem,
  Order,
  addresses,
  schema
} from './test/demo-schema.ts'
import { defineFilter, defineTextFilter } from './filters.ts'
import { findMany } from './loader.ts'
import type { DrizzleDb } from './types.ts'
import {
  type TestClient,
  createTestClient,
  drizzle,
  isSQLiteTest
} from './test/database.ts'

describe('Drizzle adapter (end-to-end on @ditojs/server + PGlite)', () => {
  let client: TestClient
  let db: DrizzleDb
  let app: Application
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  let storageDir: string
  let imprintId: number
  let genreCrimeId: number
  let genrePoetryId: number

  const req = async (
    method: string,
    urlPath: string,
    body?: unknown,
    headers?: Record<string, string>
  ) => {
    const res = await hono.fetch(
      new Request(`http://localhost${urlPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await res.text()
    return {
      status: res.status,
      headers: res.headers,
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)

    const Asset = defineModel({
      schema,
      table: 'assets',
      properties: {
        count: { hidden: true }
      }
    })

    adapter = createDrizzleAdapter({
      models: {
        Asset,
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
      database: relations => drizzle({ client, relations }),
      assets: { model: Asset }
    })
    app = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key-1'] },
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
    db = adapter.db

    const [imprint] = await db
      .insert(imprints)
      .values({ name: 'Swiss Classics', bundleDiscount: 15 })
      .returning()
    imprintId = imprint.id

    const [c1, c2] = await db
      .insert(genres)
      .values([{ name: 'Crime' }, { name: 'Poetry' }])
      .returning()
    genreCrimeId = c1.id
    genrePoetryId = c2.id

    const booksController = defineModelController({
      model: Book,
      path: 'books',
      graph: true,
      authorize: true,
      find: {
        with: {
          imprint: { properties: { id: true, name: true } },
          editions: 'ordered',
          genres: {
            properties: { id: true, name: true, order: true },
            orderBy: { order: 'asc' }
          }
        }
      },
      filters: {
        name: defineTextFilter(),
        published: z.boolean(),
        order: z.array(z.int()),
        minOrder: defineFilter({
          schema: z.int(),
          where: ({ value }) => ({ order: { gte: value } })
        })
      },
      actions: {
        'get': true,
        'post': true,
        'get :id': true,
        'patch :id': true,
        'delete :id': true,
        'get internal': defineListAction({ find: 'internal' }),
        // A `find` alone, as in `@ditojs/objection`:
        'get internal-shape': defineListAction('internal')
      }
    })

    const publishedBooksController = defineModelController({
      model: Book,
      path: 'public-books',
      authorize: true,
      find: {
        where: { published: true },
        with: { imprint: { properties: { id: true, name: true } } }
      },
      actions: {
        'get': true,
        'get :id': true,
        'patch :id': true,
        'get :id/internal': context => context.fetchRecord('internal'),
        // Both see the hidden columns of their rows, which the response drops:
        'get :id/with-note': async context => {
          const record = await context.fetchRecord('internal')
          context.header('Note-In-Action', String(record.internalNote))
          return record
        },
        'get :id/wrapped': async context => ({
          record: await context.fetchRecord('internal')
        }),
        'get notes': async context => {
          const records = await context.fetchRecords({
            find: 'internal'
          })
          context.header(
            'Notes-In-Action',
            String(records.filter((row: any) => 'internalNote' in row).length)
          )
          return records
        }
      }
    })

    const ordersController = defineModelController({
      model: Order,
      path: 'orders',
      graph: true,
      authorize: true,
      find: {
        with: {
          billingAddress: true,
          deliveryAddress: true,
          orderItems: 'ordered'
        }
      },
      actions: {
        'get': true,
        'post': true,
        'get :id': true,
        'patch :id': true,
        'delete :id': true
      }
    })

    const customersController = defineModelController({
      model: Customer,
      path: 'customers',
      graph: true,
      authorize: true,
      find: { with: { address: true } },
      actions: {
        'get': true,
        'post': true,
        'get :id': true,
        'patch :id': true,
        'delete :id': true,
        'get summary': () => ({ count: 2, passwordHash: 'not-a-record' })
      }
    })

    const assetsController = defineModelController({
      model: Asset,
      path: 'assets',
      authorize: true,
      find: {
        properties: {
          id: true,
          key: true,
          storage: true,
          file: true,
          count: true
        }
      },
      actions: {
        'post': true,
        'patch :id': true,
        'delete :id': true
      }
    })

    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          assetsController,
          booksController,
          publishedBooksController,
          ordersController,
          customersController
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('inserts, reads, patches, locks, and deletes a 3-level Book graph with hooks, hidden fields, links+extras, and assets', async () => {
    hookLog.length = 0
    const storage = app.getStorage('documents')!
    const file1: any = {
      key: 'doc-1.pdf',
      name: 'manuscript.pdf',
      type: 'application/pdf',
      size: 1024
    }
    await adapter.assets!.createAssets(db, 'documents', [file1])
    storage.signAssetFile(file1)

    const file2: any = {
      key: 'doc-2.pdf',
      name: 'guide.pdf',
      type: 'application/pdf',
      size: 2048
    }
    await adapter.assets!.createAssets(db, 'documents', [file2])
    storage.signAssetFile(file2)

    // 1. Tampered asset signature is rejected with 400
    const badAsset = await req('POST', '/api/books', {
      isbn: 'isbn-moby-dick',
      name: 'Emma',
      revision: [1, 0],
      documents: [{ ...file1, signature: 'tampered' }]
    })
    expect(badAsset.status).toBe(400)

    // 2. Record validate() rejects sellable without published (with Dito
    // error shape)
    const badSellable = await req('POST', '/api/books', {
      isbn: 'isbn-moby-dick',
      name: 'Emma',
      revision: [1, 0],
      sellable: true,
      editions: []
    })
    expect(badSellable.status).toBe(400)
    expect(badSellable.body.errors[''][0].message).toBe(
      'must be published to be sellable'
    )

    // 3. Valid 3-level graph POST (Book -> editions -> printings +
    // genres w/ extra order + imprint ref + signed asset)
    const created = await req('POST', '/api/books', {
      isbn: 'isbn-moby-dick',
      name: 'Moby Dick',
      revision: [1, 0],
      published: true,
      sellable: true,
      order: 10,
      internalNote: 'client-attempted-hidden-write',
      documents: [file1],
      imprint: { id: imprintId },
      genres: [
        { id: genreCrimeId, order: 1 },
        { id: genrePoetryId, order: 2 }
      ],
      editions: [
        {
          name: 'Hardcover',
          order: 1,
          printings: [
            { name: 'First Print', pages: 400, order: 1 },
            { name: 'Second Print', pages: 700, order: 2 }
          ]
        }
      ]
    })
    expect(created.status).toBe(201)
    const book = created.body
    expect(book.slug).toBe('moby-dick') // set by before:insert hook
    expect(
      hookLog.includes('Book:before:insert:moby-dick')
    ).toBeTruthy()
    // Hidden fields are stripped on write and read:
    expect(book.internalNote).toBe(undefined)
    expect(book.imprint.name).toBe('Swiss Classics')
    expect(book.editions.length).toBe(1)
    expect(book.editions[0].printings.length).toBe(2)
    expect(
      book.genres.map((c: any) => ({ name: c.name, order: c.order }))
    ).toStrictEqual([{ name: 'Crime', order: 1 }, { name: 'Poetry', order: 2 }])
    expect(book.documents[0].signature).toBeTruthy() // re-signed on serialize
    expect(await adapter.assets!.getCount(db, 'doc-1.pdf')).toBe(1)

    // Optimistic locking header present
    const version = created.headers.get('Dito-Record-Version')
    expect(version).toBeTruthy()

    // 4. Stale version returns 412
    const stale = await req(
      'PATCH',
      `/api/books/${book.id}`,
      { name: 'Stale Edit' },
      { 'Dito-Record-Version': '"2000-01-01T00:00:00.000Z"' }
    )
    expect(stale.status).toBe(412)

    // 5. Graph PATCH: update printing in place, delete 2nd printing,
    // swap asset doc-1 -> doc-2, update
    // link extra
    const editionId = book.editions[0].id
    const printing1Id = book.editions[0].printings[0].id
    const patched = await req(
      'PATCH',
      `/api/books/${book.id}`,
      {
        documents: [file2],
        genres: [{ id: genreCrimeId, order: 5 }],
        editions: [
          {
            id: editionId,
            name: 'Hardcover v2',
            printings: [
              { id: printing1Id, name: 'First Print Updated', pages: 450 }
            ]
          }
        ]
      },
      { 'Dito-Record-Version': version! }
    )
    expect(patched.status).toBe(200)
    expect(patched.body.editions[0].name).toBe('Hardcover v2')
    expect(patched.body.editions[0].printings.length).toBe(1)
    expect(patched.body.editions[0].printings[0].name).toBe(
      'First Print Updated'
    )
    expect(patched.body.genres).toStrictEqual([
      { id: genreCrimeId, name: 'Crime', order: 5 }
    ])
    expect(await adapter.assets!.getCount(db, 'doc-1.pdf')).toBe(0)
    expect(await adapter.assets!.getCount(db, 'doc-2.pdf')).toBe(1)

    // 6. Filtering (Where-returning filters), negation, order, and pagination
    const filtered = await req(
      'GET',
      '/api/books?filter=name:"Moby"&filter=published:true&filter=minOrder:5&range=0,9'
    )
    expect(filtered.status).toBe(200)
    expect(filtered.body.total).toBe(1)
    expect(filtered.body.results[0].id).toBe(book.id)

    // A filter that is only a schema of arrays finds any of its values:
    const anyOf = await req(
      'GET',
      `/api/books?filter=order:${book.order},999`
    )
    expect(anyOf.status).toBe(200)
    expect(anyOf.body.map((row: { id: number }) => row.id)).toStrictEqual([
      book.id
    ])
    const noneOf = await req('GET', '/api/books?filter=order:998,999')
    expect(noneOf.body).toStrictEqual([])

    const negated = await req(
      'GET',
      '/api/books?filter=!published:true'
    )
    expect(negated.status).toBe(200)
    expect(negated.body.length).toBe(0)

    // 7. Post-save rollback when PATCH escapes controller `find`
    // (public-books requires published: true)
    const escaped = await req('PATCH', `/api/public-books/${book.id}`, {
      published: false
    })
    expect(escaped.status).toBe(404)
    // Verify transaction rolled back and published is STILL true!
    const stillPublished = await req('GET', `/api/public-books/${book.id}`)
    expect(stillPublished.status).toBe(200)
    expect(stillPublished.body.published).toBe(true)

    // 8. DELETE removes owned rows, runs after:delete hook, decrements asset
    // count
    const deleted = await req('DELETE', `/api/books/${book.id}`)
    expect(deleted.status).toBe(200)
    expect(deleted.body.count).toBe(1)
    expect(
      hookLog.includes(`Book:after:delete:${book.id}`)
    ).toBeTruthy()
    expect(await adapter.assets!.getCount(db, 'doc-2.pdf')).toBe(0)
  })

  it('handles owned to-one relations in BOTH FK directions (Order parent-FK & Customer child-FK)', async () => {
    // --- Parent-FK ownedOne: Order.billingAddressId / deliveryAddressId
    // ---
    const created = await req('POST', '/api/orders', {
      orderNumber: 'ORD-001',
      billingAddress: { city: 'Zurich', country: 'CH' },
      deliveryAddress: { city: 'Basel', country: 'CH' },
      orderItems: [{ name: 'Moby Dick Paperback', price: 120, order: 1 }]
    })
    expect(created.status).toBe(201)
    const order = created.body
    const billingId = order.billingAddress.id
    const deliveryId = order.deliveryAddress.id
    expect(order.billingAddress.city).toBe('Zurich')
    expect(order.deliveryAddress.city).toBe('Basel')

    // Update billingAddress in place, set deliveryAddress to null (deletes
    // orphan!)
    const patched = await req('PATCH', `/api/orders/${order.id}`, {
      billingAddress: { id: billingId, city: 'Bern' },
      deliveryAddress: null
    })
    expect(patched.status).toBe(200)
    expect(patched.body.billingAddress.id).toBe(billingId)
    expect(patched.body.billingAddress.city).toBe('Bern')
    expect(patched.body.deliveryAddress).toBe(null)
    // Orphan delivery address row was deleted from DB
    const oldDelivery = await db
      .select()
      .from(addresses)
      .where(eq(addresses.id, deliveryId))
    expect(oldDelivery.length).toBe(0)

    // Deleting order deletes its owned billingAddress too
    await req('DELETE', `/api/orders/${order.id}`)
    const oldBilling = await db
      .select()
      .from(addresses)
      .where(eq(addresses.id, billingId))
    expect(oldBilling.length).toBe(0)

    // --- Inverse-FK ownedOne: Customer -> Address.customerId ---
    const custRes = await req('POST', '/api/customers', {
      email: 'ada@example.com',
      passwordHash: 'should-be-stripped',
      address: { city: 'London', country: 'GB' }
    })
    expect(custRes.status).toBe(201)
    expect(custRes.body.passwordHash).toBe(undefined)
    expect(custRes.body.address.city).toBe('London')
    const custAddrId = custRes.body.address.id

    // Update address in place
    const custPatch = await req('PATCH', `/api/customers/${custRes.body.id}`, {
      address: { id: custAddrId, city: 'Oxford' }
    })
    expect(custPatch.status).toBe(200)
    expect(custPatch.body.address.city).toBe('Oxford')

    // Delete customer -> deletes child address
    await req('DELETE', `/api/customers/${custRes.body.id}`)
    const goneAddr = await db
      .select()
      .from(addresses)
      .where(eq(addresses.id, custAddrId))
    expect(goneAddr.length).toBe(0)
  })

  // The query is written for Postgres:
  it.skipIf(isSQLiteTest)(
    'runs complex front query via Drizzle core CTE + window function + split loadRelations()',
    async () => {
      // Seed 2 revisions of one book + 1 other book
      await db.insert(books).values([
        {
          isbn: 'isbn-dune',
          name: 'Dune',
          slug: 'dune-v1',
          revision: [1, 0],
          published: false,
          order: 2,
          imprintId,
          createdAt: new Date('2020-01-01T00:00:00Z')
        },
        {
          isbn: 'isbn-dune',
          name: 'Dune Revised',
          slug: 'dune-v2',
          revision: [2, 0],
          published: true,
          order: 1,
          imprintId,
          createdAt: new Date('2025-01-01T00:00:00Z')
        }
      ])

      // Drizzle core SQL escape hatch (`rootQuery`) with CTE + window function
      // + LEFT JOIN, combined with split `loadRelations()` for `with`:
      const rows = (await findMany(db, Book, {
        shape: {
          with: { imprint: { properties: { id: true, name: true } } },
          query: async database => {
            const refsCte = database.$with('grouped_refs').as(
              database
                .select({
                  isbn: books.isbn,
                  refs: sql<string[]>`array_agg(distinct ${
                    books.slug
                  })`.as('refs'),
                  initiallyCreatedAt: sql<Date>`min(${
                    books.createdAt
                  })`.as(
                    'initially_created_at'
                  )
                })
                .from(books)
                .groupBy(books.isbn)
            )
            return database
              .with(refsCte)
              .select({
                id: books.id,
                isbn: books.isbn,
                name: books.name,
                imprintId: books.imprintId,
                refs: refsCte.refs,
                initiallyCreatedAt: refsCte.initiallyCreatedAt
              })
              .from(books)
              .leftJoin(refsCte, eq(books.isbn, refsCte.isbn))
              .leftJoin(
                imprints,
                eq(books.imprintId, imprints.id)
              )
              .where(eq(books.published, true))
              .orderBy(
                sql`COALESCE(${imprints.name}, ${books.name})`,
                sql`${books.order} NULLS LAST`,
                books.name
              )
          }
        }
      })) as any[]

      expect(rows.length).toBe(1)
      expect(rows[0].name).toBe('Dune Revised')
      expect(rows[0].refs.sort()).toStrictEqual(['dune-v1', 'dune-v2'])
      expect(new Date(rows[0].initiallyCreatedAt).toISOString()).toBe(
        '2020-01-01T00:00:00.000Z'
      )
      expect(rows[0].imprint.name).toBe('Swiss Classics')
    }
  )

  it('returns Admin-compatible verb-phrase validation errors', async () => {
    const res = await req('POST', '/api/books', {
      isbn: 'isbn-bad',
      name: '',
      slug: 'BAD SLUG!',
      revision: [1],
      extraUnknownKey: true
    })
    expect(res.status).toBe(400)
    expect(res.body.type).toBe('ModelValidation')
    expect(res.body.errors.name[0].message).toBe('is required')
    expect(res.body.errors.slug[0].message).toBe(
      'must match pattern "^[a-z0-9-]+$"'
    )
    expect(res.body.errors[''][0].message).toBe(
      'must not contain the key "extraUnknownKey"'
    )
  })

  it('ignores computed properties that forms send back', async () => {
    const created = await req('POST', '/api/books', {
      isbn: 'isbn-computed',
      name: 'Computed',
      revision: [1, 0],
      fullName: 'Computed 1.0',
      editionCount: 0
    })
    expect(created.status).toBe(201)

    const patched = await req(
      'PATCH',
      `/api/books/${created.body.id}`,
      {
        name: 'Computed Two',
        fullName: 'Computed 1.0',
        editionCount: 0
      }
    )
    expect(patched.status).toBe(200)
    expect(patched.body.name).toBe('Computed Two')
  })

  describe('with a book that has a hidden note', () => {
    let bookId: number

    beforeAll(async () => {
      const [book] = await db
        .insert(books)
        .values({
          isbn: 'isbn-internal',
          slug: 'internal',
          name: 'Internal',
          revision: [1, 0],
          published: true,
          sellable: true,
          internalNote: 'Not for clients'
        })
        .returning()
      bookId = book.id
    })

    it('serializes the lists of list actions', async () => {
      // The shape names the hidden column, the serializer removes it:
      const list = await req('GET', '/api/books/internal')
      expect(list.status).toBe(200)
      expect(list.body.find((row: any) => row.id === bookId)).toStrictEqual({
        id: bookId,
        name: 'Internal'
      })
      const shorthand = await req('GET', '/api/books/internal-shape')
      expect(shorthand.status).toBe(200)
      expect(shorthand.body).toStrictEqual(list.body)
    })

    it('serializes what custom actions return, after they saw raw rows', async () => {
      const record = await req(
        'GET',
        `/api/public-books/${bookId}/with-note`
      )
      expect(record.status).toBe(200)
      expect(record.headers.get('Note-In-Action')).toBe('Not for clients')
      expect(record.body.name).toBe('Internal')
      expect('internalNote' in record.body).toBe(false)

      const list = await req('GET', '/api/public-books/notes')
      expect(list.status).toBe(200)
      expect(list.headers.get('Notes-In-Action')).toBe(String(list.body.length))
      expect(list.body.some((row: any) => 'internalNote' in row)).toBe(false)
    })

    it('loads the named shapes of single records, within their find', async () => {
      const record = await req(
        'GET',
        `/api/public-books/${bookId}/internal`
      )
      expect(record.status).toBe(200)
      expect(record.body.name).toBe('Internal')
      expect(record.body.sellable).toBe(undefined)
    })

    it('serializes records nested in custom objects and paginated lists', async () => {
      const wrapped = await req(
        'GET',
        `/api/public-books/${bookId}/wrapped`
      )
      expect(wrapped.status).toBe(200)
      expect(wrapped.body.record.name).toBe('Internal')
      expect('internalNote' in wrapped.body.record).toBe(false)

      const paged = await req('GET', '/api/books/internal?range=0,10')
      expect(paged.status).toBe(200)
      expect(paged.body.total).toBeGreaterThanOrEqual(1)
      expect(
        paged.body.results.some((row: any) => 'internalNote' in row)
      ).toBe(false)
    })

    it('passes custom plain objects through untouched', async () => {
      const summary = await req('GET', '/api/customers/summary')
      expect(summary.status).toBe(200)
      expect(summary.body).toStrictEqual({
        count: 2,
        passwordHash: 'not-a-record'
      })
    })

    it('passes delete { count } through untouched while serializing saved rows', async () => {
      const created = await req('POST', '/api/assets', {
        key: 'serialize-test.txt',
        storage: 'documents',
        file: { name: 'serialize-test.txt' }
      })
      expect(created.status).toBe(201)
      expect('count' in created.body).toBe(false)

      const patched = await req('PATCH', `/api/assets/${created.body.id}`, {
        storage: 'documents'
      })
      expect(patched.status).toBe(200)
      expect('count' in patched.body).toBe(false)

      const deleted = await req('DELETE', `/api/assets/${created.body.id}`)
      expect(deleted.status).toBe(200)
      expect(deleted.body).toStrictEqual({ count: 1 })
    })
  })

  it('refuses ids that are not safe integers', async () => {
    const res = await req('GET', '/api/books/9007199254740993')
    expect(res.status).toBe(400)
  })
})
