import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { Application } from '@ditojs/app'
import {
  createApi,
  createHono,
  createValidationError
} from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './controller.ts'
import { findById } from './loader.ts'
import { defineModel } from './model.ts'
import {
  Blurb,
  blurbs,
  Book,
  bookGenres,
  books,
  ddl,
  Edition,
  editions,
  Genre,
  genres,
  hookLog,
  imprints,
  OrderItem,
  orderItems,
  orders,
  Printing,
  printings,
  schema
} from './test/demo-schema.ts'
import type { DrizzleDb, Find } from './types.ts'
import {
  type TestClient,
  createTestClient,
  drizzle,
  isSQLiteTest
} from './test/database.ts'

const versionHeader = 'Dito-Record-Version'
const graphHeader = 'Dito-Record-Graph'

// The imprint with its books, which the model of the fixture leaves out:
const Imprint = defineModel({
  schema,
  table: 'imprints',
  relations: r => ({
    books: r.many.books({
      from: r.imprints.id,
      to: r.books.imprintId
    })
  })
})

// The orders with those that follow them up, and with items of their own
// that they don't own:
const Order = defineModel({
  schema,
  table: 'orders',
  timestamps: true,
  properties: {
    updatedAt: { version: true }
  },
  relations: r => ({
    previousOrder: r.one.orders({
      from: r.orders.previousOrderNumber,
      to: r.orders.orderNumber
    }),
    followUps: r.many.orders({
      from: r.orders.orderNumber,
      to: r.orders.previousOrderNumber
    }),
    orderItems: r.many.orderItems({
      from: r.orders.id,
      to: r.orderItems.orderId
    })
  })
})

const actions = {
  'get': true,
  'post': true,
  'get :id': true,
  'patch :id': true
} as const

describe('saves of model controllers', () => {
  let client: TestClient
  let db: DrizzleDb
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  let storageDir: string
  // The statements that the database runs, as Drizzle logs them:
  const statements: string[] = []

  const define = (
    path: string,
    definition: Partial<ModelControllerDefinition> = {}
  ) =>
    defineModelController({
      model: Book,
      path,
      authorize: true,
      actions,
      ...definition
    })

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await hono.request(`/api/${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      data: text ? JSON.parse(text) : null
    }
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Book,
        Edition,
        Printing,
        Imprint,
        Genre,
        Blurb,
        Order,
        OrderItem
      },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => statements.push(query) }
        })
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
    db = adapter.db

    const withEditions: Find = {
      with: {
        imprint: true,
        editions: 'ordered',
        genres: { properties: { id: true, name: true } }
      }
    }
    const graph = { find: withEditions, graph: true }
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          define('books', graph),
          define('delta-books', { ...graph, delta: true }),
          define('whole-books', {
            ...graph,
            delta: true,
            actions: { ...actions, 'patch :id': { delta: false } }
          }),
          define('plain-books', { find: withEditions, delta: true }),
          define('named-books', {
            find: { properties: { id: true, name: true } },
            actions: {
              ...actions,
              // Books with editions need names of three letters, which the
              // shape of the controller doesn't tell:
              'patch :id': async ({ database, params, next }) => {
                const saved = await next()
                const book = await findById(database, Book, +params.id, {
                  with: { editions: true }
                })
                if (book!.name.length < 3 && book!.editions.length > 0) {
                  throw createValidationError([
                    { path: ['name'], message: 'is too short for editions' }
                  ])
                }
                return saved
              }
            }
          }),
          define('title-only-books', {
            find: { properties: { name: true, updatedAt: true } }
          }),
          define('editions', { model: Edition, graph: true, delta: true }),
          ...[false, true].map(graph =>
            define(`published-books-${graph}`, {
              find: { where: { published: true } },
              graph
            })
          ),
          define('blurbs', {
            model: Blurb,
            delta: true,
            actions: {
              ...actions,
              'delete :id': true,
              'put :id': async ({ database, params, data }) => {
                await database
                  .update(blurbs)
                  .set({ text: data.text })
                  .where(eq(blurbs.id, +params.id))
                return findById(database, Blurb, +params.id)
              },
              'post :id/publish': async ({ database, params }) => {
                await database
                  .update(blurbs)
                  .set({ text: 'Published' })
                  .where(eq(blurbs.id, +params.id))
                return findById(database, Blurb, +params.id)
              }
            }
          }),
          define('graph-imprints', {
            model: Imprint,
            graph: true,
            find: { with: { books: true } }
          }),
          define('orders', {
            model: Order,
            graph: true,
            delta: true,
            find: { with: { followUps: true, orderItems: true } }
          }),
          define('imprints', {
            model: Imprint,
            delta: true,
            actions: { 'get :id': true, 'patch :id': true },
            relations: {
              books: { actions: { ...actions, 'delete :id': true } }
            }
          })
        ]
      })
    )
  })

  afterEach(async () => {
    for (const table of [
      printings,
      editions,
      bookGenres,
      books,
      genres,
      imprints,
      blurbs,
      orderItems,
      orders
    ]) {
      await db.delete(table)
    }
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  const insertBook = async (values: Record<string, unknown> = {}) => {
    const [book] = await db
      .insert(books)
      .values({
        isbn: 'isbn-book',
        name: 'Book',
        slug: 'book',
        revision: [1, 0],
        ...values
      })
      .returning()
    const inserted = await db
      .insert(editions)
      .values([
        { bookId: book.id, name: 'One', order: 1 },
        { bookId: book.id, name: 'Two', order: 2 }
      ])
      .returning()
    return { ...book, editions: inserted }
  }

  const insertGenres = () =>
    db
      .insert(genres)
      .values([{ name: 'Crime' }, { name: 'Poetry' }])
      .returning()

  const loadVersion = async (path: string) => {
    const { headers } = await request('GET', path)
    return { [versionHeader]: headers.get(versionHeader)! }
  }

  const getEditionNames = async () => {
    const rows = await db.select().from(editions).orderBy(editions.name)
    return rows.map(({ name }: { name: string }) => name)
  }

  // The statements of `run()` that match `pattern`:
  const collectStatements = async (
    run: () => Promise<unknown>,
    pattern: RegExp
  ) => {
    const start = statements.length
    await run()
    return statements.slice(start).filter(statement => pattern.test(statement))
  }

  const collectWrites = (run: () => Promise<unknown>) =>
    collectStatements(run, /^(insert|update|delete)\b/)

  it.each([false, true])(
    'refuses saves that leave its records, with graph: %s',
    async graph => {
      const { id } = await insertBook({ published: true })
      const path = `published-books-${graph}`
      const patched = await request('PATCH', `${path}/${id}`, {
        name: 'Draft',
        published: false
      })
      expect(patched.status).toBe(404)
      const posted = await request('POST', path, {
        isbn: 'isbn-new',
        name: 'New',
        revision: [1, 0]
      })
      expect(posted.status).toBe(404)
      expect(await db.select().from(books)).toMatchObject([
        { name: 'Book', published: true }
      ])
    }
  )

  it('refuses saves that leave the records of the parent', async () => {
    const [imprint, other] = await db
      .insert(imprints)
      .values([{ name: 'Classics' }, { name: 'Moderns' }])
      .returning()
    const { id } = await insertBook({ imprintId: imprint.id })
    const { status } = await request(
      'PATCH',
      `imprints/${imprint.id}/books/${id}`,
      { name: 'Moved', imprintId: other.id }
    )
    expect(status).toBe(404)
    expect(await db.select().from(books)).toMatchObject([
      { name: 'Book', imprintId: imprint.id }
    ])
  })

  describe('with `graph`', () => {
    it('writes nothing for a patch of the loaded graph', async () => {
      const { id } = await insertBook()
      const [crime] = await insertGenres()
      await db.insert(bookGenres).values({ bookId: id, genreId: crime.id })
      const { data: book } = await request('GET', `books/${id}`)
      let patched: Awaited<ReturnType<typeof request>>
      const writes = await collectWrites(async () => {
        patched = await request('PATCH', `books/${id}`, book)
      })
      expect(patched!.status).toBe(200)
      expect(patched!.data).toEqual(book)
      expect(writes).toEqual([])
    })

    it('checks the graph with relations the shape leaves out', async () => {
      const { id } = await insertBook()
      const url = `named-books/${id}`
      const short = await request('PATCH', url, { name: 'Bo' })
      expect(short.status).toBe(400)
      expect(short.data.errors).toEqual({
        name: [{ message: 'is too short for editions' }]
      })
      const [row] = await db.select().from(books).where(eq(books.id, id))
      expect(row.name).toBe('Book')

      const { status, data } = await request('PATCH', url, { name: 'Books' })
      expect(status).toBe(200)
      expect(data).toEqual({ id, name: 'Books' })
    })

    it('answers 404 for rows that are not those of the record', async () => {
      const { id } = await insertBook()
      const other = await insertBook()
      const patch = (edition: object) =>
        request('PATCH', `books/${id}`, { editions: [edition] })
      const [foreign] = other.editions
      expect(await patch({ id: foreign.id, name: 'Taken' })).toEqual(
        expect.objectContaining({
          status: 404,
          data: {
            status: 404,
            message: `'Edition' model with id ${foreign.id} not found`
          }
        })
      )
      expect(await patch({ id: 1234, name: 'Taken' })).toMatchObject({
        status: 404,
        data: { message: `'Edition' model with id 1234 not found` }
      })
      expect(await getEditionNames()).toEqual(['One', 'One', 'Two', 'Two'])
    })

    it('refuses removed rows without `graph` too', async () => {
      const [imprint] = await db
        .insert(imprints)
        .values({ name: 'Classics' })
        .returning()
      const unsupported = {
        status: 400,
        data: { message: `Unsupported graph control property '#removed'.` }
      }
      expect(
        await request('PATCH', `imprints/${imprint.id}`, {
          'name': 'Moderns',
          '#removed': true
        })
      ).toMatchObject(unsupported)
      expect(
        await request('POST', 'plain-books', {
          'isbn': 'isbn-new',
          'name': 'New',
          'revision': [1, 0],
          '#removed': true
        })
      ).toMatchObject(unsupported)
      expect(await db.select().from(imprints)).toMatchObject([
        { name: 'Classics' }
      ])
      expect(await db.select().from(books)).toEqual([])
    })

    describe('and lists of records that are neither owned nor linked', () => {
      const insertImprint = async () => {
        const [imprint] = await db
          .insert(imprints)
          .values({ name: 'Classics' })
          .returning()
        const one = await insertBook({ name: 'One', imprintId: imprint.id })
        const two = await insertBook({ name: 'Two' })
        return { imprint, one, two }
      }

      const getBooks = async () => {
        const rows: { name: string; imprintId: number | null }[] = await db
          .select()
          .from(books)
          .orderBy(books.name)
        return rows.map(({ name, imprintId }) => [name, imprintId])
      }

      const insertOrders = (numbers: Record<string, string | null>) =>
        db
          .insert(orders)
          .values(
            Object.entries(numbers).map(
              ([orderNumber, previousOrderNumber]) => ({
                orderNumber,
                previousOrderNumber
              })
            )
          )
          .returning()

      const getOrders = async () => {
        const rows: {
          orderNumber: string
          previousOrderNumber: string | null
        }[] = await db.select().from(orders).orderBy(orders.orderNumber)
        return Object.fromEntries(
          rows.map(row => [row.orderNumber, row.previousOrderNumber])
        )
      }

      it('relates the records in them, and unrelates the others', async () => {
        const { imprint, one, two } = await insertImprint()
        const { status, data } = await request(
          'PATCH',
          `graph-imprints/${imprint.id}`,
          { books: [{ id: two.id, name: 'Renamed' }] }
        )
        expect(status).toBe(200)
        expect(data.books).toMatchObject([{ id: two.id, name: 'Two' }])
        expect(await getBooks()).toEqual([
          ['One', null],
          ['Two', imprint.id]
        ])
        const emptied = await request(
          'PATCH',
          `graph-imprints/${imprint.id}`,
          { books: [] }
        )
        expect(emptied.status).toBe(200)
        expect(await getBooks()).toEqual([
          ['One', null],
          ['Two', null]
        ])
        // The editions of the books stay with them:
        expect(one.editions).toHaveLength(2)
        expect(await getEditionNames()).toEqual(['One', 'One', 'Two', 'Two'])
      })

      it('relates them to new records', async () => {
        const { one, two } = await insertImprint()
        const { status, data } = await request('POST', 'graph-imprints', {
          name: 'Moderns',
          books: [{ id: one.id }, { id: two.id }]
        })
        expect(status).toBe(201)
        expect(await getBooks()).toEqual([
          ['One', data.id],
          ['Two', data.id]
        ])
      })

      it('inserts the records without an id', async () => {
        const { imprint, one } = await insertImprint()
        const { status } = await request(
          'PATCH',
          `graph-imprints/${imprint.id}`,
          {
            books: [
              { id: one.id },
              { isbn: 'isbn-three', name: 'Three', revision: [1, 0] }
            ]
          }
        )
        expect(status).toBe(200)
        expect(await getBooks()).toEqual([
          ['One', imprint.id],
          ['Three', imprint.id],
          ['Two', null]
        ])
        const invalid = await request(
          'PATCH',
          `graph-imprints/${imprint.id}`,
          { books: [{ id: one.id }, { name: 'Four' }] }
        )
        expect(invalid.status).toBe(400)
        expect(Object.keys(invalid.data.errors)).toEqual([
          'books/1/isbn',
          'books/1/revision'
        ])
      })

      it('answers 404 for records that do not exist', async () => {
        const { imprint } = await insertImprint()
        expect(
          await request('PATCH', `graph-imprints/${imprint.id}`, {
            books: [{ id: 1234 }]
          })
        ).toMatchObject({
          status: 404,
          data: { message: `'Book' model with id 1234 not found` }
        })
        expect(await getBooks()).toEqual([
          ['One', imprint.id],
          ['Two', null]
        ])
      })

      it('keeps the records that deltas leave out', async () => {
        const [first] = await insertOrders({ A: null, B: 'A', C: 'A', D: null })
        const url = `orders/${first.id}`
        const patch = async (followUps: object[]) =>
          request(
            'PATCH',
            url,
            { '#delta': true, followUps },
            await loadVersion(url)
          )
        const [, second, third, fourth] = await db
          .select()
          .from(orders)
          .orderBy(orders.orderNumber)
        expect((await patch([{ id: fourth.id }])).status).toBe(200)
        expect(await getOrders()).toEqual({ A: null, B: 'A', C: 'A', D: 'A' })
        const removed = await patch([
          { 'id': second.id, '#removed': true },
          { id: third.id }
        ])
        expect(removed.status).toBe(200)
        expect(await getOrders()).toEqual({ A: null, B: null, C: 'A', D: 'A' })
        // Only the related records can be removed:
        expect(
          (await patch([{ 'id': second.id, '#removed': true }])).status
        ).toBe(404)
      })

      it('refuses to unrelate records that need their key', async () => {
        const [order] = await insertOrders({ A: null })
        await db
          .insert(orderItems)
          .values({ orderId: order.id, name: 'Item', price: 10 })
        expect(
          await request('PATCH', `orders/${order.id}`, { orderItems: [] })
        ).toMatchObject({
          status: 400,
          data: {
            message: (
              `Unable to unrelate the records of the relation 'orderItems' ` +
              `of the model 'Order': 'orderId' of the model 'OrderItem' is ` +
              `required.`
            )
          }
        })
        expect(await db.select().from(orderItems)).toMatchObject([
          { orderId: order.id }
        ])
      })
    })
  })

  it('runs the hooks of the rows of graphs that change only', async () => {
    const { id, editions } = await insertBook()
    const [one, two] = editions
    hookLog.length = 0
    const { status } = await request('PATCH', `books/${id}`, {
      editions: [one, { ...two, name: 'Changed' }]
    })
    expect(status).toBe(200)
    expect(hookLog).toEqual([`Edition:before:update:${two.id}`])
  })

  describe('with a version', () => {
    const insertBlurb = async (values: { version?: number | null } = {}) => {
      const [blurb] = await db
        .insert(blurbs)
        .values({ text: 'Blurb', ...values })
        .returning()
      return blurb
    }

    it('sends the version of records', async () => {
      const { id, editions } = await insertBook()
      const version = await loadVersion(`books/${id}`)
      expect(version[versionHeader]).toMatch(/^"\d{4}-/)
      // Also when the shape leaves it out:
      expect(await loadVersion(`named-books/${id}`)).toEqual(version)
      const created = await request('POST', 'books', {
        isbn: 'isbn-new',
        name: 'New',
        revision: [1, 0]
      })
      expect(created.headers.get(versionHeader)).toMatch(/^"\d{4}-/)
      const list = await request('GET', 'books')
      expect(list.headers.has(versionHeader)).toBe(false)
      const edition = await request('GET', `editions/${editions[0].id}`)
      expect(edition.headers.has(versionHeader)).toBe(false)
    })

    it('answers with only the version', async () => {
      const { id, editions } = await insertBook()
      const { status, headers, data } = await request(
        'GET',
        `books/${id}/record-version`
      )
      expect(status).toBe(204)
      expect(data).toBeNull()
      expect(headers.get(versionHeader)).toBe(
        (await loadVersion(`books/${id}`))[versionHeader]
      )
      for (const path of ['books/0', `editions/${editions[0].id}`]) {
        const { status } = await request('GET', `${path}/record-version`)
        expect(status).toBe(404)
      }
    })

    it('throws for the reserved action of the record version', () => {
      expect(() =>
        define('books', {
          actions: { 'get :id/record-version': () => null }
        })
      ).toThrow(`Invalid action: 'get :id/record-version' is reserved.`)
    })

    it('refuses saves of records that changed since', async () => {
      const { id } = await insertBook()
      const url = `books/${id}`
      const version = await loadVersion(url)
      const saved = await request('PATCH', url, { name: 'A' }, version)
      expect(saved.status).toBe(200)
      const stale = await request('PATCH', url, { name: 'B' }, version)
      expect(stale).toMatchObject({
        status: 412,
        data: {
          message: (
            'The record changed since it was loaded. Copy your unsaved ' +
            'changes, then reload it.'
          )
        }
      })
      const next = { [versionHeader]: saved.headers.get(versionHeader)! }
      expect(next).toEqual(await loadVersion(url))
      const again = await request('PATCH', url, { name: 'C' }, next)
      expect(again.status).toBe(200)
      const [row] = await db.select().from(books).where(eq(books.id, id))
      expect(row.name).toBe('C')
    })

    // Dates have milliseconds on SQLite:
    it.skipIf(isSQLiteTest)(
      'accepts checked saves when timestamp versions have microseconds',
      async () => {
        const { id } = await insertBook()
        const url = `books/${id}`
        const setUpdatedAt = (ts: string) =>
          client.query(`UPDATE books SET updated_at = $1 WHERE id = $2`, [
            ts,
            id
          ])

        // Microsecond timestamp truncated to ms when read into a JS Date:
        await setUpdatedAt('2026-12-21 14:00:00.123456+00')
        const version = await loadVersion(url)
        expect(version[versionHeader]).toBe('"2026-12-21T14:00:00.123Z"')
        const saved = await request('PATCH', url, { name: 'Micro A' }, version)
        expect(saved.status).toBe(200)
        // Stale version still fails with 412:
        const stale = await request('PATCH', url, { name: 'Micro B' }, version)
        expect(stale.status).toBe(412)

        // Upper edge of the same millisecond (.123999) also matches:
        await setUpdatedAt('2026-12-21 14:00:00.123999+00')
        const edgeVersion = await loadVersion(url)
        expect(edgeVersion[versionHeader]).toBe('"2026-12-21T14:00:00.123Z"')
        const edgeSaved = await request(
          'PATCH',
          url,
          { name: 'Micro Edge' },
          edgeVersion
        )
        expect(edgeSaved.status).toBe(200)

        // A timestamp 1ms later (.124000) does not match the .123Z version:
        await setUpdatedAt('2026-12-21 14:00:00.124000+00')
        const nextMsStale = await request(
          'PATCH',
          url,
          { name: 'Should Fail' },
          edgeVersion
        )
        expect(nextMsStale.status).toBe(412)

        // A row populated by Postgres DEFAULT now() (microseconds) also works:
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO books (isbn, name, slug, revision)
         VALUES ('isbn-now', 'Now', 'now', '[1, 0]'::jsonb)
         RETURNING id`
        )
        const nowUrl = `books/${rows[0].id}`
        const nowVersion = await loadVersion(nowUrl)
        expect(
          (await request('PATCH', nowUrl, { name: 'Now Updated' }, nowVersion))
            .status
        ).toBe(200)
        expect(
          (await request('PATCH', nowUrl, { name: 'Now Stale' }, nowVersion))
            .status
        ).toBe(412)
      }
    )

    // Transactions lock the whole database on SQLite:
    it.skipIf(isSQLiteTest)(
      'locks the version that it checks until the save ends',
      async () => {
        const { id } = await insertBook()
        const url = `books/${id}`
        const version = await loadVersion(url)
        const getLocks = (run: () => Promise<unknown>) =>
          collectStatements(run, /^select "updated_at" from .* for update$/)
        expect(
          await getLocks(() => request('PATCH', url, { name: 'A' }, version))
        ).toHaveLength(1)
        // Neither saves without a version nor reads of it lock the record:
        expect(
          await getLocks(async () => {
            await request('PATCH', url, { name: 'B' })
            await request('GET', `${url}/record-version`)
          })
        ).toEqual([])
      }
    )

    it('writes the next version when only relations change', async () => {
      const { id, editions } = await insertBook()
      const url = `books/${id}`
      const version = await loadVersion(url)
      const body = {
        editions: editions.map(({ id }: { id: number }) => ({
          id,
          name: 'Changed'
        }))
      }
      expect((await request('PATCH', url, body, version)).status).toBe(200)
      expect(await loadVersion(url)).not.toEqual(version)
      expect((await request('PATCH', url, body, version)).status).toBe(412)
    })

    it('counts the versions of saves, and ignores them in the body', async () => {
      const { id } = await insertBlurb()
      const url = `blurbs/${id}`
      const checked = await request(
        'PATCH',
        url,
        { text: 'A', version: 9 },
        await loadVersion(url)
      )
      expect(checked.data).toEqual({ id, text: 'A', version: 1 })
      // Also those of saves without a version:
      const unchecked = await request('PATCH', url, { text: 'B', version: 9 })
      expect(unchecked.data).toEqual({ id, text: 'B', version: 2 })
      expect(unchecked.headers.get(versionHeader)).toBe('2')
    })

    it('starts the versions of records without one at 1', async () => {
      for (const send of [true, false]) {
        const { id } = await insertBlurb({ version: null })
        const url = `blurbs/${id}`
        const version = await loadVersion(url)
        expect(version).toEqual({ [versionHeader]: 'null' })
        const { data } = await request(
          'PATCH',
          url,
          { text: 'A' },
          send ? version : {}
        )
        expect(data).toEqual({ id, text: 'A', version: 1 })
      }
    })

    it('checks no saves without a version', async () => {
      const { id } = await insertBook()
      for (const name of ['A', 'B']) {
        const { status } = await request('PATCH', `books/${id}`, { name })
        expect(status).toBe(200)
      }
    })

    it('checks and sends the version on custom record write actions', async () => {
      const { id } = await insertBlurb()
      const url = `blurbs/${id}`
      const version = await loadVersion(url)
      const stale = { [versionHeader]: '7' }
      expect((await request('PUT', url, { text: 'Stale' }, stale)).status).toBe(
        412
      )
      expect(
        (await request('POST', `${url}/publish`, undefined, stale)).status
      ).toBe(412)
      const replaced = await request('PUT', url, { text: 'Replaced' }, version)
      expect(replaced.status).toBe(200)
      expect(replaced.headers.get(versionHeader)).toBe('0')
      const published = await request(
        'POST',
        `${url}/publish`,
        undefined,
        version
      )
      expect(published).toMatchObject({
        status: 200,
        data: { text: 'Published' }
      })
    })

    it('checks the versions of records that it deletes', async () => {
      const { id } = await insertBlurb()
      const url = `blurbs/${id}`
      const version = await loadVersion(url)
      await request('PATCH', url, { text: 'A' }, version)
      expect((await request('DELETE', url, undefined, version)).status).toBe(
        412
      )
      expect(await db.select().from(blurbs)).toHaveLength(1)
      const deleted = await request(
        'DELETE',
        url,
        undefined,
        await loadVersion(url)
      )
      expect(deleted.data).toEqual({ count: 1 })
    })

    it('checks the versions of the records of relations', async () => {
      const [imprint] = await db
        .insert(imprints)
        .values({ name: 'Classics' })
        .returning()
      const { id } = await insertBook({ imprintId: imprint.id })
      const url = `imprints/${imprint.id}/books/${id}`
      const { headers } = await request('GET', url)
      const version = { [versionHeader]: headers.get(versionHeader)! }
      expect(headers.get(graphHeader)).toBe('{}')
      const body = { '#delta': true, 'name': 'Changed' }
      expect((await request('PATCH', url, body, version)).status).toBe(200)
      expect((await request('PATCH', url, body, version)).status).toBe(412)
      expect((await request('DELETE', url, undefined, version)).status).toBe(
        412
      )
      expect((await request('GET', `${url}/record-version`)).status).toBe(204)
    })
  })

  describe('with `delta`', () => {
    it('sends the relations that the record holds', async () => {
      const [imprint] = await db
        .insert(imprints)
        .values({ name: 'Classics' })
        .returning()
      const { id, editions } = await insertBook()
      const getGraph = async (path: string) =>
        (await request('GET', path)).headers.get(graphHeader)
      expect(await getGraph(`delta-books/${id}`)).toBe(
        '{"editions":{"printings":{}},"genres":{}}'
      )
      expect(await getGraph(`plain-books/${id}`)).toBe('{}')
      expect(await getGraph(`books/${id}`)).toBeNull()
      expect(await getGraph(`whole-books/${id}`)).toBeNull()
      expect(await getGraph(`editions/${editions[0].id}`)).toBeNull()
      expect(await getGraph('delta-books')).toBeNull()
      // Relations without a record aren't held:
      await db.update(books).set({ imprintId: imprint.id })
      expect(await getGraph(`delta-books/${id}`)).toBe(
        '{"imprint":{},"editions":{"printings":{}},"genres":{}}'
      )
      const created = await request('POST', 'delta-books', {
        isbn: 'isbn-new',
        name: 'New',
        revision: [1, 0]
      })
      expect(created.headers.get(graphHeader)).toBe(
        '{"editions":{},"genres":{}}'
      )
    })

    it('only saves the changes', async () => {
      const { id, editions } = await insertBook()
      const url = `delta-books/${id}`
      const version = await loadVersion(url)
      const { status, data, headers } = await request(
        'PATCH',
        url,
        {
          '#delta': true,
          'editions': [
            { 'id': editions[0].id, '#removed': true },
            { name: 'Three' }
          ]
        },
        version
      )
      expect(status).toBe(200)
      expect(data.name).toBe('Book')
      expect(await getEditionNames()).toEqual(['Three', 'Two'])
      expect(headers.get(versionHeader)).not.toBe(version[versionHeader])
      expect(headers.get(graphHeader)).toBe(
        '{"editions":{"printings":{}},"genres":{}}'
      )
    })

    it('keeps the nested rows that it leaves out', async () => {
      const { id, editions } = await insertBook()
      const [first, second] = await db
        .insert(printings)
        .values([
          { editionId: editions[0].id, name: 'First' },
          { editionId: editions[0].id, name: 'Second' }
        ])
        .returning()
      const url = `delta-books/${id}`
      const { status } = await request(
        'PATCH',
        url,
        {
          '#delta': true,
          'editions': [
            {
              id: editions[0].id,
              printings: [
                { id: first.id, name: 'Changed' },
                { name: 'Third' }
              ]
            }
          ]
        },
        await loadVersion(url)
      )
      expect(status).toBe(200)
      expect(await getEditionNames()).toEqual(['One', 'Two'])
      const rows = await db.select().from(printings).orderBy(printings.name)
      expect(rows.map(({ name }: { name: string }) => name)).toEqual([
        'Changed',
        'Second',
        'Third'
      ])
      expect(rows[1].id).toBe(second.id)
    })

    it('links and unlinks the records of other models', async () => {
      const { id } = await insertBook()
      const [crime, poetry] = await insertGenres()
      await db.insert(bookGenres).values({ bookId: id, genreId: crime.id })
      const url = `delta-books/${id}`
      const patch = async (genres: object[]) =>
        request(
          'PATCH',
          url,
          { '#delta': true, genres },
          await loadVersion(url)
        )
      const getNames = (data: { genres: { name: string }[] }) =>
        data.genres.map(({ name }) => name).sort()
      const linked = await patch([{ id: poetry.id }])
      expect(linked.status).toBe(200)
      expect(getNames(linked.data)).toEqual(['Crime', 'Poetry'])
      const unlinked = await patch([{ 'id': crime.id, '#removed': true }])
      expect(unlinked.status).toBe(200)
      expect(getNames(unlinked.data)).toEqual(['Poetry'])
      expect(await db.select().from(genres)).toHaveLength(2)
    })

    it.each(['delta-books', 'plain-books'])(
      'keeps the version of %s when nothing changed',
      async path => {
        const { id } = await insertBook()
        const url = `${path}/${id}`
        const version = await loadVersion(url)
        let status: number
        const writes = await collectWrites(async () => {
          ;({ status } = await request(
            'PATCH',
            url,
            { '#delta': true },
            version
          ))
        })
        expect(status!).toBe(200)
        expect(writes).toEqual([])
        expect(await loadVersion(url)).toEqual(version)
      }
    )

    it('applies deltas without `graph` as patches', async () => {
      const { id } = await insertBook()
      const url = `plain-books/${id}`
      const { status, data } = await request(
        'PATCH',
        url,
        { '#delta': true, 'name': 'A' },
        await loadVersion(url)
      )
      expect(status).toBe(200)
      expect(data.name).toBe('A')
    })

    it('refuses deltas that it does not take', async () => {
      const { id, editions } = await insertBook()
      const version = await loadVersion(`books/${id}`)
      const send = async (
        path: string,
        delta: unknown,
        headers?: Record<string, string>
      ) => {
        const body = { '#delta': delta, 'name': 'A' }
        return request('PATCH', path, body, headers)
      }
      const unsupported = {
        status: 400,
        data: { message: `Unsupported graph control property '#delta'.` }
      }
      expect(await send(`books/${id}`, true, version)).toMatchObject(
        unsupported
      )
      expect(await send(`whole-books/${id}`, true, version)).toMatchObject(
        unsupported
      )
      expect(
        await send(`editions/${editions[0].id}`, true, version)
      ).toMatchObject(unsupported)
      expect(await send(`delta-books/${id}`, false, version)).toMatchObject(
        unsupported
      )
      // Without the version of the record:
      expect(await send(`delta-books/${id}`, true)).toMatchObject({
        status: 428,
        data: {
          message: `Deltas require the version of the record in '${
            versionHeader
          }'.`
        }
      })
      const created = await request('POST', 'delta-books', {
        '#delta': true,
        'isbn': 'isbn-new',
        'name': 'New',
        'revision': [1, 0]
      })
      expect(created).toMatchObject(unsupported)
      expect(await db.select().from(books)).toMatchObject([{ name: 'Book' }])
      const [blurb] = await db
        .insert(blurbs)
        .values({ text: 'Blurb' })
        .returning()
      const blurbVersion = await loadVersion(`blurbs/${blurb.id}`)
      const putDelta = await request(
        'PUT',
        `blurbs/${blurb.id}`,
        { '#delta': true, 'text': 'Changed' },
        blurbVersion
      )
      expect(putDelta).toMatchObject(unsupported)
      const postDelta = await request(
        'POST',
        `blurbs/${blurb.id}/publish`,
        { '#delta': true },
        blurbVersion
      )
      expect(postDelta).toMatchObject(unsupported)
    })

    it('refuses removed rows outside of the lists of deltas', async () => {
      const { id, editions } = await insertBook()
      const removed = { 'id': editions[0].id, '#removed': true }
      const whole = await request('PATCH', `books/${id}`, {
        editions: [removed]
      })
      expect(whole).toMatchObject({
        status: 400,
        data: {
          message: `Unsupported graph control property '#removed' at 'editions/0'.`
        }
      })
      const url = `delta-books/${id}`
      const version = await loadVersion(url)
      const unmarked = await request(
        'PATCH',
        url,
        { '#delta': true, 'editions': [{ ...removed, '#removed': false }] },
        version
      )
      expect(unmarked.status).toBe(400)
      const root = await request(
        'PATCH',
        url,
        { '#delta': true, '#removed': true },
        version
      )
      expect(root).toMatchObject({
        status: 400,
        data: { message: `Unsupported graph control property '#removed'.` }
      })
      expect(await getEditionNames()).toEqual(['One', 'Two'])
    })
  })

  it('fetches default get :id in one query without an extra existence check', async () => {
    const { id } = await insertBook()
    await db.update(books).set({ published: true }).where(eq(books.id, id))
    statements.length = 0
    const res = await request('GET', `published-books-false/${id}`)
    expect(res.status).toBe(200)
    expect(res.data.id).toBe(id)
    expect(statements.filter(sql => sql.startsWith('select '))).toHaveLength(1)
  })

  it('sets Location on post from the inserted id even when find omits id', async () => {
    const res = await request('POST', 'title-only-books', {
      isbn: 'isbn-title-only',
      name: 'Title Only',
      revision: [1, 0]
    })
    expect(res.status).toBe(201)
    expect(res.data.name).toBe('Title Only')
    expect(res.data.id).toBeUndefined()
    expect(res.headers.get('location')).toMatch(
      /^\/api\/title-only-books\/\d+$/
    )
  })
})
