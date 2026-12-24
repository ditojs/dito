import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Application } from '@ditojs/app'
import { createApi, createHono, defineController } from '@ditojs/server'
import * as drizzleExports from './index.ts'
import {
  createDrizzleAdapter,
  defineListAction,
  defineModel,
  defineModelController,
  fetchRecord,
  fetchRecords,
  serializeResult
} from './index.ts'
import { markRecords, serializeRow } from './serialize.ts'
import { books, ddl, genres, imprints, schema } from './test/demo-schema.ts'
import {
  type TestClient,
  createTestClient,
  drizzle,
  isSQLiteTest
} from './test/database.ts'

// Books whose day of publication counts, not its time, and whose documents
// are one list of assets, with previews of their own:
const Book = defineModel({
  schema,
  table: 'books',
  properties: {
    updatedAt: { version: true },
    internalNote: { hidden: true },
    createdAt: { type: 'date' }
  },
  assets: {
    'documents': { storage: 'documents' },
    'documents/*/preview': { storage: 'documents' }
  }
})

const Genre = defineModel({
  schema,
  table: 'genres'
})

const Imprint = defineModel({
  schema,
  table: 'imprints',
  relations: r => ({
    books: r.many.books({ from: r.imprints.id, to: r.books.imprintId })
  })
})

const WildcardBook = defineModel({
  schema,
  table: 'books',
  assets: {
    '*': { storage: 'documents' }
  }
})

describe('Drizzle serialization of records', () => {
  let client: TestClient
  let storageDir: string
  let app: Application
  let hono: ReturnType<typeof createHono>
  let bookId: number
  let genreId: number
  let imprintId: number

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)
    const adapter = createDrizzleAdapter({
      models: { Book, Genre, Imprint, WildcardBook },
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: {
        log: false,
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
    const [genre] = await adapter.db
      .insert(genres)
      .values({ name: 'Novel' })
      .returning()
    genreId = genre.id
    const [imprint] = await adapter.db
      .insert(imprints)
      .values({ name: 'Penguin' })
      .returning()
    imprintId = imprint.id
    const [book] = await adapter.db
      .insert(books)
      .values({
        isbn: 'isbn-emma',
        name: 'Emma',
        slug: 'emma',
        revision: [1, 0],
        internalNote: 'Not for readers',
        imprintId,
        // Drizzle reads and writes dates as midnight in UTC:
        releasedOn: new Date('1815-12-23'),
        documents: [
          { key: 'emma.pdf', name: 'emma.pdf' },
          {
            key: 'emma.epub',
            name: 'emma.epub',
            preview: { key: 'emma.png', name: 'emma.png' }
          }
        ],
        createdAt: new Date('1815-12-23T12:00:00Z')
      })
      .returning()
    bookId = book.id
    hono = createHono()
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            authorize: true,
            actions: {
              'get': true,
              // The same records and objects in several places:
              'get twice': async context => {
                const rows = await context.fetchRecords()
                const summary = { count: rows.length }
                return { rows, again: rows, summary, total: summary }
              },
              'get names': defineListAction({
                properties: { id: true, name: true }
              }),
              'get nested': async context => {
                const [book] = await context.fetchRecords()
                const attached = {
                  id: book.id,
                  name: 'Attached',
                  internalNote: 'Secret nested note',
                  createdAt: new Date('1815-12-23T12:00:00Z'),
                  documents: [{ key: 'nested.pdf', name: 'nested.pdf' }]
                }
                markRecords(Book, [attached])
                return Object.assign(book, {
                  attached,
                  items: [null, attached]
                })
              },
              'post :id/archive': () => 0
            }
          }),
          defineController({
            path: 'custom',
            authorize: true,
            actions: {
              'get books': async () => {
                const rows = await fetchRecords(Book)
                return serializeResult(app, {
                  books: rows,
                  meta: { count: rows.length }
                })
              },
              'get plain-book': async () => ({
                book: await fetchRecord(Book, bookId, {
                  properties: {
                    id: true,
                    name: true,
                    internalNote: true,
                    createdAt: true,
                    documents: true
                  }
                })
              })
            }
          })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  const request = async (method: string, url: string) => {
    const res = await hono.fetch(
      new Request(`http://localhost/api/${url}`, { method })
    )
    return { status: res.status, headers: res.headers, body: await res.json() }
  }

  it('formats dates, hides columns and adds the urls of assets', async () => {
    const { body } = await request('GET', 'books')
    const [book] = body
    expect(book.createdAt).toBe('1815-12-23')
    expect(book).not.toHaveProperty('internalNote')
    // Signed, as they were uploaded:
    const getFile = (name: string) => ({
      key: name,
      name,
      url: `http://localhost/e/m/${name}`,
      signature: expect.any(String)
    })
    expect(book.documents).toStrictEqual([
      getFile('emma.pdf'),
      { ...getFile('emma.epub'), preview: getFile('emma.png') }
    ])
  })

  // SQLite has no columns of dates without a time:
  it.skipIf(isSQLiteTest)(
    'formats the columns of dates without marking them',
    async () => {
      // Drizzle reads them as midnight in UTC, which is the day before west of
      // it. The tests run in Zurich, and Node follows changes of `TZ`:
      const { TZ } = process.env
      process.env.TZ = 'America/New_York'
      try {
        const { body } = await request('GET', 'books')
        expect(body[0].releasedOn).toBe('1815-12-23')
      } finally {
        process.env.TZ = TZ
      }
    }
  )

  it('formats only the dates that records have', async () => {
    const { body } = await request('GET', 'books/names')
    expect(body).toStrictEqual([{ id: bookId, name: 'Emma' }])
  })

  it('formats records and other objects once, wherever they are', async () => {
    const { body } = await request('GET', 'books/twice')
    expect(body.rows).toStrictEqual(body.again)
    expect(body.rows[0].createdAt).toBe('1815-12-23')
    expect(body.total).toStrictEqual({ count: 1 })
  })

  it('sends other values as they are, without versions', async () => {
    const { status, headers, body } = await request(
      'POST',
      `books/${bookId}/archive`
    )
    expect(status).toBe(200)
    expect(body).toBe(0)
    expect(headers.has('Dito-Record-Version')).toBe(false)
  })

  it('formats marked records attached to non-relation properties and handles null array items', async () => {
    const { body } = await request('GET', 'books/nested')
    expect(body).not.toHaveProperty('internalNote')
    expect(body.attached).not.toHaveProperty('internalNote')
    expect(body.attached.createdAt).toBe('1815-12-23')
    expect(body.attached.documents[0]).toMatchObject({
      key: 'nested.pdf',
      signature: expect.any(String)
    })
    expect(body.items[0]).toBeNull()
    expect(body.items[1]).toStrictEqual(body.attached)
  })

  it('exports serializeResult (and not serializeRow) for non-model controllers', async () => {
    expect('serializeRow' in drizzleExports).toBe(false)
    const { body } = await request('GET', 'custom/books')
    expect(body.meta).toStrictEqual({ count: 1 })
    expect(body.books).toHaveLength(1)
    expect(body.books[0]).not.toHaveProperty('internalNote')
    expect(body.books[0].createdAt).toBe('1815-12-23')
    expect(body.books[0].documents[0]).toMatchObject({
      key: 'emma.pdf',
      url: 'http://localhost/e/m/emma.pdf',
      signature: expect.any(String)
    })

    // `serializeRow` formats plain/unmarked rows directly:
    const raw = {
      id: bookId,
      name: 'Plain',
      internalNote: 'Secret',
      createdAt: new Date('1815-12-23T12:00:00Z'),
      documents: [{ key: 'plain.pdf', name: 'plain.pdf' }]
    }
    const serialized = serializeRow(app, Book, raw)
    expect(serialized).toBe(raw)
    expect(serialized).not.toHaveProperty('internalNote')
    expect(serialized.createdAt).toBe('1815-12-23')
    expect(serialized.documents[0]).toMatchObject({
      key: 'plain.pdf',
      url: 'http://localhost/p/l/plain.pdf',
      signature: expect.any(String)
    })
    expect(Symbol.for('@ditojs/drizzle/serialize/records') in globalThis).toBe(
      false
    )
  })

  it('serializes marked rows in plain controllers and JSON.stringify() without mutating live rows or double-formatting', async () => {
    // Plain defineController() returning fetchRecord() without wrapper:
    const { body } = await request('GET', 'custom/plain-book')
    expect(body.book).not.toHaveProperty('internalNote')
    expect(body.book.createdAt).toBe('1815-12-23')
    expect(body.book.documents[0]).toMatchObject({
      key: 'emma.pdf',
      url: 'http://localhost/e/m/emma.pdf',
      signature: expect.any(String)
    })

    // JSON.stringify() outside HTTP strips hidden, formats dates, signs assets,
    // without mutating the live row:
    const row = await fetchRecord(Book, bookId, {
      properties: {
        id: true,
        name: true,
        internalNote: true,
        createdAt: true,
        documents: true
      }
    })
    const firstJson = JSON.parse(JSON.stringify(row))
    const secondJson = JSON.parse(JSON.stringify(row))
    expect(firstJson).not.toHaveProperty('internalNote')
    expect(firstJson.createdAt).toBe('1815-12-23')
    expect(firstJson.documents[0]).toMatchObject({
      key: 'emma.pdf',
      url: 'http://localhost/e/m/emma.pdf',
      signature: expect.any(String)
    })
    expect(secondJson).toStrictEqual(firstJson)
    // Live row remains unmutated:
    expect(row.internalNote).toBe('Not for readers')
    expect(row.createdAt).toBeInstanceOf(Date)
    expect(row.documents[0]).not.toHaveProperty('signature')

    // Models whose serialization plan has no work do not get a `toJSON`:
    const genre = await fetchRecord(Genre, genreId)
    expect('toJSON' in genre).toBe(false)

    // Calling serializeResult() then JSON.stringify() does not double-format:
    const storage = app.getStorage('documents')!
    const signSpy = vi.spyOn(storage, 'signAssetFile')
    serializeResult(app, row)
    const afterSerialize = JSON.parse(JSON.stringify(row))
    serializeResult(app, row)
    expect(afterSerialize).toStrictEqual(firstJson)
    // Signed once per asset file (3 files: emma.pdf, emma.epub, emma.png):
    expect(signSpy).toHaveBeenCalledTimes(3)
    signSpy.mockRestore()

    // Wildcard asset roots clone before signing, leaving live rows intact:
    const wildcard = await fetchRecord(WildcardBook, bookId, {
      properties: { id: true, documents: true }
    })
    const wildcardJson = JSON.parse(JSON.stringify(wildcard))
    expect(wildcardJson.documents[0]).toMatchObject({
      key: 'emma.pdf',
      signature: expect.any(String)
    })
    expect(wildcard.documents[0]).not.toHaveProperty('signature')

    // Nested relation arrays format child rows without mutating them:
    const imprint = await fetchRecord(Imprint, imprintId, {
      with: {
        books: {
          properties: {
            id: true,
            name: true,
            internalNote: true,
            createdAt: true,
            documents: true
          }
        }
      }
    })
    const imprintJson = JSON.parse(JSON.stringify(imprint))
    expect(imprintJson.books[0]).not.toHaveProperty('internalNote')
    expect(imprintJson.books[0].createdAt).toBe('1815-12-23')
    expect(imprint.books[0].internalNote).toBe('Not for readers')

    // serializeResult() passes non-objects through and skips shared arrays:
    expect(serializeResult(app, null)).toBeNull()
    const rows = await fetchRecords(Book, {
      properties: { id: true, name: true, internalNote: true }
    })
    const shared = serializeResult(app, { rows, again: rows })
    expect(shared.rows).toBe(shared.again)
    expect(shared.rows[0]).not.toHaveProperty('internalNote')
  })
})
