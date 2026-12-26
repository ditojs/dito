import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { Application, AssetFile } from '@ditojs/app'
import { isUnverifiedImport } from '@ditojs/app/internal'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import { fetchRecord, validateRecord } from './records.ts'
import { insertRecord, patchRecord } from './save.ts'
import { validateGraphData } from './validation.ts'
import {
  Book,
  assets,
  books,
  ddl,
  Edition,
  editions,
  genres,
  Genre,
  Imprint,
  orders,
  Printing,
  printRuns,
  proofs,
  schema
} from './test/demo-schema.ts'
import type { DrizzleDb, Row } from './types.ts'
import {
  createTestClient,
  drizzle,
  insertRows,
  isPostgresTest,
  isSQLiteTest,
  type TestClient
} from './test/database.ts'

function createClient(hono: ReturnType<typeof createHono>) {
  return async (method: string, urlPath: string, body?: unknown) => {
    const response = await hono.fetch(
      new Request(`http://localhost${urlPath}`, {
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
}

describe('Rules of columns', () => {
  let client: TestClient
  let adapter: DrizzleAdapter
  let storageDir: string
  let send: ReturnType<typeof createClient>

  const book = {
    isbn: 'isbn-rules',
    name: 'Rules',
    revision: [1, 0]
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Book, Edition, Printing, Imprint, Genre },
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
    const hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            authorize: true,
            graph: true,
            actions: { 'post': true, 'get :id': true, 'patch :id': true }
          })
        ]
      })
    )
    send = createClient(hono)
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('requires the properties of inserts, but not those of patches', async () => {
    const insert = await send('POST', '/api/books', {
      isbn: 'isbn-missing',
      revision: [1, 0]
    })
    expect(insert.status).toBe(400)
    expect(insert.body.errors.name[0].message).toBe('is required')

    const created = await send('POST', '/api/books', book)
    expect(created.status).toBe(201)
    const patch = await send('PATCH', `/api/books/${created.body.id}`, {
      isbn: 'isbn-patched'
    })
    expect(patch.status).toBe(200)
    expect(patch.body.isbn).toBe('isbn-patched')

    // Patches still check the properties that they set:
    const empty = await send('PATCH', `/api/books/${created.body.id}`, {
      name: ''
    })
    expect(empty.status).toBe(400)
    expect(empty.body.errors.name[0].message).toBe('is required')
  })

  it('requires the columns that are not null and have no default', async () => {
    // `isbn` has no rule, and no default:
    const missing = await send('POST', '/api/books', {
      name: 'No ISBN',
      revision: [1, 0]
    })
    expect(missing.status).toBe(400)
    expect(missing.body.errors.isbn[0].message).toBe('is required')
    expect(missing.body.errors.published).toBe(undefined)

    // Nullable columns accept null, others don't:
    const nullable = await send('POST', '/api/books', { ...book, order: null })
    expect(nullable.status).toBe(201)
    const notNullable = await send('POST', '/api/books', {
      ...book,
      published: null
    })
    expect(notNullable.status).toBe(400)
    expect(notNullable.body.errors.published[0].message).toBe(
      'must be a boolean'
    )
  })

  it('checks the types of columns', async () => {
    const response = await send('POST', '/api/books', {
      ...book,
      order: 'first',
      published: 'yes'
    })
    expect(response.status).toBe(400)
    expect(response.body.errors.order[0].message).toBe('must be a whole number')
    expect(response.body.errors.published[0].message).toBe('must be a boolean')
  })

  it('validates JSON columns that are tuples', async () => {
    const created = await send('POST', '/api/books', book)
    expect(created.status).toBe(201)
    expect(created.body.revision).toStrictEqual([1, 0])

    const short = await send('POST', '/api/books', { ...book, revision: [1] })
    expect(short.status).toBe(400)
    expect(short.body.errors.revision).toBeDefined()

    const wrong = await send('POST', '/api/books', {
      ...book,
      revision: [1, 'x']
    })
    expect(wrong.status).toBe(400)
    expect(wrong.body.errors['revision/1'][0].message).toBe(
      'must be a whole number'
    )

    const patched = await send('PATCH', `/api/books/${created.body.id}`, {
      revision: [2, 1]
    })
    expect(patched.status).toBe(200)
    expect(patched.body.revision).toStrictEqual([2, 1])
    expect(
      (
        await send('PATCH', `/api/books/${created.body.id}`, {
          revision: [2.5, 1]
        })
      ).status
    ).toBe(400)
  })

  it('validates JSON columns that are arrays of asset files', async () => {
    const storage = adapter.app.getStorage('documents')!
    const sign = <T extends object>(file: T) => {
      const signed = file as T & { signature?: string }
      storage.signAssetFile(signed as any)
      return signed
    }
    const file = sign({
      key: 'rules-1.pdf',
      name: 'rules.pdf',
      type: 'application/pdf',
      size: 100
    })
    const created = await send('POST', '/api/books', {
      ...book,
      documents: [file]
    })
    expect(created.status).toBe(201)
    expect(created.body.documents[0].key).toBe('rules-1.pdf')

    // Signed files that the storage accepts still need all their properties:
    const incomplete = sign({
      key: 'rules-2.pdf',
      name: 'rules.pdf',
      type: 'application/pdf'
    })
    const invalid = await send('POST', '/api/books', {
      ...book,
      documents: [incomplete]
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.errors['documents/0/size'][0].message).toBe(
      'is required'
    )

    const notFiles = await send('POST', '/api/books', {
      ...book,
      documents: [{ name: 'x' }]
    })
    expect(notFiles.status).toBe(400)
    expect(notFiles.body.message).toBe(`Invalid asset file 'x'`)
  })

  it('preserves the unverified-import flag across Zod asset parsing', async () => {
    const ImportBook = defineModel({
      schema,
      table: 'books',
      assets: { 'documents/*': { storage: 'documents' } },
      properties: {
        documents: { type: 'array', items: { type: 'asset' } }
      }
    })
    const importAdapter = createDrizzleAdapter({
      models: { Book: ImportBook },
      database: relations => drizzle({ client, relations })
    })
    const importApp = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: {
          documents: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/uploads',
            allowedImports: ['https://example.com/**']
          }
        }
      },
      adapters: { main: importAdapter }
    })
    await importApp.setup()
    const importStorage = importApp.getStorage('documents')!

    const unsigned = {
      key: importStorage.getUniqueKey('unsigned.pdf'),
      name: 'unsigned.pdf',
      type: 'application/pdf',
      size: 42,
      url: 'https://example.com/unsigned.pdf'
    }
    const signed: Record<string, any> = {
      key: 'signed-1.pdf',
      name: 'signed.pdf',
      type: 'application/pdf',
      size: 42,
      url: 'https://example.com/signed.pdf'
    }
    importStorage.signAssetFile(signed as any)

    const parsed = await validateGraphData(
      importAdapter,
      importAdapter.db,
      ImportBook,
      { documents: [unsigned, signed] },
      { patch: true, graph: false, trustedAssets: false }
    )
    expect(parsed.documents[0]).toBeInstanceOf(AssetFile)
    expect(parsed.documents[0]).not.toBe(unsigned)
    expect(isUnverifiedImport(parsed.documents[0])).toBe(true)
    expect(parsed.documents[1]).toBeInstanceOf(AssetFile)
    expect(isUnverifiedImport(parsed.documents[1])).toBe(false)
  })

  it('accepts dates as the strings of JSON', async () => {
    const Asset = defineModel({ schema, table: 'assets' })
    const id = await insertRecord(adapter, adapter.db, Asset, {
      key: 'dated',
      storage: 'documents',
      file: {},
      createdAt: '2020-01-01T00:00:00.000Z'
    })
    const [stored] = await adapter.db
      .select()
      .from(assets)
      .where(eq(assets.id, id))
    expect(stored.createdAt.toISOString()).toBe('2020-01-01T00:00:00.000Z')
  })

  it('refuses unknown keys, but drops computed properties', async () => {
    const created = await send('POST', '/api/books', book)
    const unknown = await send('PATCH', `/api/books/${created.body.id}`, {
      nope: true
    })
    expect(unknown.status).toBe(400)
    expect(unknown.body.errors[''][0].message).toBe(
      'must not contain the key "nope"'
    )

    const computed = await send('PATCH', `/api/books/${created.body.id}`, {
      name: 'Computed',
      fullName: 'ignored',
      editionCount: 5
    })
    expect(computed.status).toBe(200)
    expect(computed.body.name).toBe('Computed')
  })

  it('checks the whole record with the validate of the model', async () => {
    const response = await send('POST', '/api/books', {
      ...book,
      sellable: true
    })
    expect(response.status).toBe(400)
    expect(response.body.type).toBe('ModelValidation')
    expect(response.body.errors[''][0].message).toBe(
      'must be published to be sellable'
    )

    const sellable = await send('POST', '/api/books', {
      ...book,
      published: true,
      sellable: true
    })
    expect(sellable.status).toBe(201)
  })
})

describe('Rules with validate, formats and models', () => {
  let client: TestClient
  let adapter: DrizzleAdapter
  let send: ReturnType<typeof createClient>

  // The checks run after the types of the columns, and can be async:
  const contexts: unknown[] = []
  const takenNames = new Set(['Crime'])
  const Labelled = defineModel({
    schema,
    table: 'imprints',
    properties: {
      name: { format: 'capitalized' },
      bundleDiscount: {
        // Sync, and with the context of the validation:
        validate({ data, options, app, adapter }) {
          contexts.push({ options, app, adapter })
          return data <= 50 ? [] : ['must be at most 50']
        }
      }
    }
  })
  const Unique = defineModel({
    schema,
    table: 'genres',
    properties: {
      name: {
        // Async, with an error at the value:
        async validate({ data }) {
          await Promise.resolve()
          return data !== 'Draft'
        }
      }
    },
    // Async, with an error at a property of the data:
    async validate({ data }) {
      await Promise.resolve()
      if (data.name && takenNames.has(data.name)) {
        return [{ message: 'is taken', path: ['name'] }]
      }
    }
  })
  // Holds the data of genres in a JSON column, which the models in the adapter
  // name by their keys:
  const Shelf = defineModel({
    schema,
    table: 'books',
    properties: { documents: { items: { type: 'Unique' } } }
  })

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Labelled, Unique, Shelf },
      database: relations => drizzle({ client, relations }),
      formats: {
        capitalized: z.string().regex(/^[A-Z]/, 'must start with a capital')
      }
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    const hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: ['labelled', 'unique'].map((path, index) =>
          defineModelController({
            model: index === 0 ? Labelled : Unique,
            path,
            authorize: true,
            actions: { 'post': true, 'patch :id': true }
          })
        )
      })
    )
    send = createClient(hono)
  })

  afterAll(async () => {
    await client.close()
  })

  it('checks the formats of the adapter', async () => {
    const invalid = await send('POST', '/api/labelled', { name: 'lower' })
    expect(invalid.status).toBe(400)
    expect(invalid.body.errors.name[0].message).toBe(
      'must start with a capital'
    )
    expect(
      (await send('POST', '/api/labelled', { name: 'Upper' })).status
    ).toBe(
      201
    )
  })

  it('runs the validate of properties with the context', async () => {
    const invalid = await send('POST', '/api/labelled', {
      name: 'Heavy',
      bundleDiscount: 60
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.errors.bundleDiscount[0].message).toBe(
      'must be at most 50'
    )
    const [{ options, app, adapter: received }] = contexts.slice(-1) as any[]
    expect(options).toStrictEqual({ patch: false, async: true, graph: false })
    expect(app).toBe(adapter.app)
    expect(received).toBe(adapter)

    const created = await send('POST', '/api/labelled', {
      name: 'Light',
      bundleDiscount: 10
    })
    expect(created.status).toBe(201)
    const patched = await send('PATCH', `/api/labelled/${created.body.id}`, {
      bundleDiscount: 70
    })
    expect(patched.status).toBe(400)
    expect(contexts.slice(-1)[0]).toMatchObject({
      options: { patch: true, async: true, graph: false }
    })
  })

  it('runs async validate of properties and models', async () => {
    // A property's check that returns `false` fails at the value:
    const draft = await send('POST', '/api/unique', { name: 'Draft' })
    expect(draft.status).toBe(400)
    expect(draft.body.type).toBe('ModelValidation')
    expect(draft.body.errors.name[0].message).toBe('is invalid')

    // The model's check sees the data, and answers at the property's path:
    const created = await send('POST', '/api/unique', { name: 'Poetry' })
    expect(created.status).toBe(201)
    const taken = await send('POST', '/api/unique', { name: 'Crime' })
    expect(taken.status).toBe(400)
    expect(taken.body.message).toBe(
      'The provided data for the Unique model is not valid'
    )
    expect(taken.body.errors.name[0].message).toBe('is taken')

    // Patches run it with the data that they have:
    const patched = await send('PATCH', `/api/unique/${created.body.id}`, {
      name: 'Poetry'
    })
    expect(patched.status).toBe(200)
    const takenPatch = await send('PATCH', `/api/unique/${created.body.id}`, {
      name: 'Crime'
    })
    expect(takenPatch.status).toBe(400)
  })

  it('looks up the models of the adapter by their names', async () => {
    const file = { id: 1, name: 'Poetry' }
    const base = { isbn: 'isbn-shelf', name: 'Shelf', revision: [1, 0] }
    const id = await insertRecord(adapter, adapter.db, Shelf, {
      ...base,
      slug: 'shelf',
      documents: [file]
    })
    const [stored] = await adapter.db
      .select()
      .from(books)
      .where(eq(books.id, id))
    expect(stored.documents).toStrictEqual([file])

    const error = await insertRecord(adapter, adapter.db, Shelf, {
      ...base,
      slug: 'shelf-2',
      documents: [{ name: 'Draft' }]
    }).catch(error => error)
    expect(error.status).toBe(400)
    expect(error.errors['documents/0/name'][0].message).toBe('is invalid')
  })

  it('refuses invalid rules when the adapter is created', () => {
    const Typo = defineModel({
      schema,
      table: 'genres',
      // @ts-expect-error: `typo` is no keyword.
      properties: { name: { typo: true } }
    })
    expect(() =>
      createDrizzleAdapter({
        models: { Typo },
        database: relations => drizzle({ client, relations })
      })
    ).toThrow(`Unknown keyword 'typo' in schema.`)
  })
})

describe('Rules that the types of columns imply', () => {
  let client: TestClient
  let adapter: DrizzleAdapter
  let PrintRun: ReturnType<typeof definePrintRun>
  let LooseRun: ReturnType<typeof definePrintRun>
  let PairRun: ReturnType<typeof definePrintRun>
  let StrictRun: ReturnType<typeof definePrintRun>

  // Rules describe what the columns can't say, such as lists within lists:
  const definePrintRun = (properties = {}) =>
    defineModel({
      schema,
      table: 'printRuns',
      properties: {
        sheets: { items: { type: 'array', items: { type: 'integer' } } },
        ...properties
      }
    })

  const run = { formats: ['hardcover'] }

  const insert = (data: Row, model = PrintRun) =>
    insertRecord(adapter, adapter.db, model, data)

  const getErrors = async (data: Row, model = PrintRun) => {
    const error = await insert(data, model).catch(error => error)
    return error.errors
  }

  const getStored = async (id: number) => {
    const [stored] = await adapter.db
      .select()
      .from(printRuns)
      .where(eq(printRuns.id, id))
    return stored
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    PrintRun = definePrintRun()
    // Postgres takes UUIDs of any version:
    LooseRun = definePrintRun({ batchUid: { format: 'guid' } })
    PairRun = definePrintRun({
      formats: { tuple: [{ type: 'string' }, { type: 'string' }] },
      finishes: { tuple: [{ minLength: 1 }], items: { minLength: 1 } },
      sheets: { tuple: [{ items: { type: 'integer' } }] }
    })
    StrictRun = definePrintRun({
      finishes: { items: { minLength: 1 } },
      inkCodes: { items: () => ({ minLength: 2 }) },
      plates: { items: { nullable: true, items: { minLength: 2 } } }
    })
    adapter = createDrizzleAdapter({
      models: { LooseRun, PairRun, PrintRun, StrictRun },
      database: relations => drizzle({ client, relations }),
      formats: { guid: z.guid() }
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  afterAll(async () => {
    await client.close()
  })

  it('takes the numbers of numeric columns', async () => {
    const stored = await getStored(await insert({ ...run, unitCost: 2.5 }))
    expect(stored.unitCost).toBe(2.5)

    const errors = await getErrors({ ...run, unitCost: 'cheap' })
    expect(errors.unitCost[0].message).toBe('must be a number')
  })

  // Only Postgres has columns of lists:
  it.runIf(isPostgresTest)(
    'checks array columns as lists of their items',
    async () => {
      const data = {
        formats: ['hardcover', 'paperback'],
        finishes: ['matte'],
        inkCodes: ['C', 'MYK']
      }
      const stored = await getStored(await insert(data))
      expect(stored).toMatchObject(data)

      const errors = await getErrors({
        formats: [1],
        finishes: ['shiny'],
        inkCodes: ['CMYK']
      })
      expect(errors['formats/0'][0].message).toBe('must be a string')
      expect(errors['finishes/0'][0].message).toBe(
        'must be one of the allowed values'
      )
      expect(errors['inkCodes/0'][0].message).toBe(
        'must be at most 3 characters long'
      )

      const noList = await getErrors({ formats: 'hardcover' })
      expect(noList.formats[0].message).toBe('must be a list')
    }
  )

  it('takes exactly the items of tuples in array columns', async () => {
    const formats = ['hardcover', 'paperback']
    const stored = await getStored(await insert({ formats }, PairRun))
    expect(stored.formats).toStrictEqual(formats)

    const short = await getErrors({ formats: ['hardcover'] }, PairRun)
    expect(short.formats[0].message).toBe('must contain at least 2 items')

    const long = await getErrors({ formats: [...formats, 'ebook'] }, PairRun)
    expect(long.formats[0].message).toBe('must contain at most 2 items')
  })

  // Only Postgres has columns of lists:
  it.runIf(isPostgresTest)(
    'adds what array columns say about their items to rules of items',
    async () => {
      const finishes = ['matte', 'gloss']
      const stored = await getStored(
        await insert({ ...run, finishes, inkCodes: ['K1'] }, StrictRun)
      )
      expect(stored).toMatchObject({ finishes, inkCodes: ['K1'] })

      const errors = await getErrors(
        { ...run, finishes: ['shiny'], inkCodes: ['K', 'PMS1'] },
        StrictRun
      )
      expect(errors['finishes/0'][0].message).toBe(
        'must be one of the allowed values'
      )
      expect(errors['inkCodes/0'][0].message).toBe(
        'must be at least 2 characters long'
      )
      expect(errors['inkCodes/1'][0].message).toBe(
        'must be at most 3 characters long'
      )
    }
  )

  it.runIf(isPostgresTest)(
    'adds what array columns say about their items to tuples',
    async () => {
      const formats = ['hardcover', 'paperback']
      const errors = await getErrors(
        { formats, finishes: ['shiny', 'dull'] },
        PairRun
      )
      for (const path of ['finishes/0', 'finishes/1']) {
        expect(errors[path][0].message).toBe(
          'must be one of the allowed values'
        )
      }

      // Lists within lists are left to the rule:
      const stored = await getStored(
        await insert({ formats, sheets: [[1, 2]] }, PairRun)
      )
      expect(stored.sheets).toStrictEqual([[1, 2]])
    }
  )

  it.runIf(isPostgresTest)(
    'checks the lists within lists that columns declare',
    async () => {
      const plates = [['C1', 'M1'], ['K1', 'K2']]
      for (const model of [PrintRun, StrictRun]) {
        const stored = await getStored(await insert({ ...run, plates }, model))
        expect(stored.plates).toStrictEqual(plates)

        const errors = await getErrors({ ...run, plates: [['PMS1']] }, model)
        expect(errors['plates/0/0'][0].message).toBe(
          'must be at most 3 characters long'
        )
      }
      expect(await getErrors({ ...run, plates: ['C1'] }, StrictRun)).toEqual({
        'plates/0': [expect.objectContaining({ message: 'must be a list' })]
      })
      const errors = await getErrors({ ...run, plates: [['C']] }, StrictRun)
      expect(errors['plates/0/0'][0].message).toBe(
        'must be at least 2 characters long'
      )
    }
  )

  it('requires the lists of array columns, or takes null for them', async () => {
    const errors = await getErrors({ finishes: null })
    expect(errors.formats[0].message).toBe('is required')
    expect(errors.finishes).toBe(undefined)

    const stored = await getStored(await insert({ ...run, finishes: null }))
    expect(stored.finishes).toBe(null)
  })

  it('leaves the lists within lists to the rule', async () => {
    const sheets = [
      [1, 2],
      [3, 4]
    ]
    const stored = await getStored(await insert({ ...run, sheets }))
    expect(stored.sheets).toStrictEqual(sheets)

    const errors = await getErrors({ ...run, sheets: [[1, 'two']] })
    expect(errors['sheets/0/1'][0].message).toBe('must be a whole number')
  })

  // SQLite has no columns of these types:
  it.skipIf(isSQLiteTest)(
    'checks the formats of dates, times and UUIDs in strings',
    async () => {
      const data = {
        printedOn: '2026-03-01',
        pressTime: '14:30:00',
        batchUid: '0190a5c2-7b1e-7c3a-9f4d-2b6e8a1c5d70'
      }
      const stored = await getStored(
        await insert({ ...run, ...data, approvedAt: '2026-03-01T14:30:00Z' })
      )
      expect(stored).toMatchObject(data)
      expect(new Date(stored.approvedAt).toISOString()).toBe(
        '2026-03-01T14:30:00.000Z'
      )

      const errors = await getErrors({
        ...run,
        printedOn: '1 March',
        pressTime: 'noon',
        approvedAt: 'yesterday',
        batchUid: 'batch-1'
      })
      expect(errors.printedOn[0].message).toBe('must be a valid date')
      expect(errors.pressTime[0].message).toBe('must be a valid time')
      if (isPostgresTest) {
        expect(errors.approvedAt[0].message).toBe(
          'must be a valid date and time'
        )
        expect(errors.batchUid[0].message).toBe('must be a valid UUID')
      }
    }
  )

  // Only Postgres has columns of UUIDs:
  it.runIf(isPostgresTest)('lets rules name other formats', async () => {
    const batchUid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    const errors = await getErrors({ ...run, batchUid })
    expect(errors.batchUid[0].message).toBe('must be a valid UUID')

    const stored = await getStored(
      await insert({ ...run, batchUid }, LooseRun)
    )
    expect(stored.batchUid).toBe(batchUid)
  })
})

describe('Graphs of records', () => {
  let client: TestClient
  let app: Application
  let adapter: DrizzleAdapter
  let storageDir: string

  const adapters: unknown[] = []
  const bookValidateCalls: { hasEditions: boolean; graph: boolean }[] = []
  const Edition = defineModel({
    schema,
    table: 'editions',
    relations: r => ({
      book: r.one.books({
        from: r.editions.bookId,
        to: r.books.id
      })
    }),
    assets: { cover: { storage: 'covers' } },
    properties: {
      name: { minLength: 1 },
      cover: { type: 'asset' },
      order: { default: 7 }
    },
    validate({ data, adapter }) {
      adapters.push(adapter)
      return data.name === 'Draft' ? ['is a draft'] : []
    }
  })
  const Book = defineModel({
    schema,
    table: 'books',
    relations: r => ({
      editions: r.many.editions({
        from: r.books.id,
        to: r.editions.bookId
      })
    }),
    ownedRelations: ['editions'],
    validate({ data, options }) {
      bookValidateCalls.push({
        hasEditions: 'editions' in data,
        graph: options.graph
      })
      const isIncomplete = (
        options.graph &&
        data.published &&
        !(data.editions?.length > 0)
      )
      return isIncomplete ? ['has no editions'] : []
    }
  })
  // Holds the data of a book and its editions in a JSON column:
  const Order = defineModel({
    schema,
    table: 'orders',
    properties: { bookSnapshot: { type: 'Book' } }
  })

  const book = {
    isbn: 'isbn-graph',
    name: 'Graph',
    slug: 'graph',
    revision: [1, 0]
  }

  const createAdapter = () =>
    createDrizzleAdapter({
      models: { Book, Edition, Order },
      database: relations => drizzle({ client, relations })
    })

  const getErrors = async (insert: Promise<unknown>) => {
    const error: any = await insert.catch(error => error)
    return error.errors
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createAdapter()
    app = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: {
          covers: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/covers'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('reports the errors of all records, also of their validate', async () => {
    const errors = await getErrors(
      insertRecord(
        adapter,
        adapter.db,
        Book,
        { ...book, editions: [{ name: '' }, { name: 'Draft' }] },
        { graph: true }
      )
    )
    expect(errors['editions/0/name'][0].message).toBe('is required')
    expect(errors['editions/1'][0].message).toBe('is a draft')

    // The book has an error of its own, so its `validate()` doesn't run:
    const published = await getErrors(
      insertRecord(
        adapter,
        adapter.db,
        Book,
        { ...book, published: true, editions: 'none' },
        { graph: true }
      )
    )
    expect(published.editions[0].message).toBe('must be a list')
    expect(published['']).toBe(undefined)
  })

  it('validates graph nodes shallowly on saves and whole graphs in validateRecord', async () => {
    bookValidateCalls.length = 0
    const id = await insertRecord(
      adapter,
      adapter.db,
      Book,
      {
        ...book,
        isbn: 'isbn-shallow',
        slug: 'shallow',
        published: true,
        editions: [{ name: 'First' }]
      },
      { graph: true }
    )
    expect(bookValidateCalls).toEqual([{ hasEditions: false, graph: false }])

    // A delta patch with partial relations still validates each node shallowly:
    const saved = await fetchRecord(Book, id, { with: { editions: true } })
    bookValidateCalls.length = 0
    await patchRecord(
      adapter,
      adapter.db,
      Book,
      id,
      {
        name: 'Updated',
        published: true,
        editions: [{ id: saved.editions[0].id, name: 'Second' }]
      },
      { graph: true, delta: true }
    )
    expect(bookValidateCalls).toEqual([{ hasEditions: false, graph: false }])

    // `validateRecord` passes the whole graph with `options.graph: true`:
    bookValidateCalls.length = 0
    const errors = await getErrors(
      validateRecord(Book, { ...book, published: true, editions: [] })
    )
    expect(errors[''][0].message).toBe('has no editions')
    expect(bookValidateCalls).toEqual([{ hasEditions: true, graph: true }])

    bookValidateCalls.length = 0
    await validateRecord(Book, {
      ...book,
      published: true,
      editions: [{ name: 'Complete' }]
    })
    expect(bookValidateCalls).toEqual([{ hasEditions: true, graph: true }])
  })

  it('validates the data of models in JSON columns as graphs', async () => {
    const bookSnapshot = { ...book, editions: [{ name: 'Paperback' }] }
    const id = await insertRecord(adapter, adapter.db, Order, {
      orderNumber: 'G-1',
      bookSnapshot
    })
    const [stored] = await adapter.db
      .select()
      .from(orders)
      .where(eq(orders.id, id))
    // It is stored as sent, with the defaults of its rules:
    expect(stored.bookSnapshot).toStrictEqual({
      ...book,
      editions: [{ name: 'Paperback', order: 7 }]
    })

    // The rules and `validate()` of the models in it report at their paths:
    const errors = await getErrors(
      insertRecord(adapter, adapter.db, Order, {
        orderNumber: 'G-2',
        bookSnapshot: {
          ...book,
          editions: [{ name: '' }, { name: 'Draft' }, { name: 5 }]
        }
      })
    )
    expect(errors['bookSnapshot/editions/0/name'][0].message).toBe(
      'is required'
    )
    expect(errors['bookSnapshot/editions/1'][0].message).toBe('is a draft')
    expect(errors['bookSnapshot/editions/2/name'][0]).toStrictEqual({
      message: 'must be a string',
      keyword: 'invalid_type'
    })

    const published = await getErrors(
      insertRecord(adapter, adapter.db, Order, {
        orderNumber: 'G-3',
        bookSnapshot: { ...book, published: true }
      })
    )
    expect(published.bookSnapshot[0].message).toBe('has no editions')

    const noBook = await getErrors(
      insertRecord(adapter, adapter.db, Order, {
        orderNumber: 'G-4',
        bookSnapshot: 'Graph'
      })
    )
    expect(noBook.bookSnapshot[0].message).toBe('must be an object')
  })

  it('verifies the asset files of the records in a graph', async () => {
    const storage = app.getStorage('covers')!
    const cover = {
      key: 'cover-1.jpg',
      name: 'cover.jpg',
      type: 'image/jpeg',
      size: 100
    }
    const signed: typeof cover & { signature?: string } = { ...cover }
    storage.signAssetFile(signed)

    const tampered = await insertRecord(
      adapter,
      adapter.db,
      Book,
      {
        ...book,
        editions: [
          { name: 'Hardcover', cover: { ...signed, signature: 'tampered' } }
        ]
      },
      { graph: true }
    ).catch(error => error)
    expect(tampered.status).toBe(400)
    expect(tampered.message).toBe(
      `Invalid asset signature for file 'cover.jpg'`
    )

    const id = await insertRecord(
      adapter,
      adapter.db,
      Book,
      { ...book, editions: [{ name: 'Hardcover', cover: signed }] },
      { graph: true }
    )
    const [stored] = await adapter.db
      .select()
      .from(editions)
      .where(eq(editions.bookId, id))
    expect(stored.cover).toStrictEqual(cover)
  })

  it('takes the keys of records from their relations', async () => {
    const bookId = await insertRecord(adapter, adapter.db, Book, book)
    const insert = (data: Row, graph = true) =>
      insertRecord(adapter, adapter.db, Edition, data, { graph })

    const id = await insert({ name: 'Related', book: { id: bookId } })
    const [stored] = await adapter.db
      .select()
      .from(editions)
      .where(eq(editions.id, id))
    expect(stored).toMatchObject({ name: 'Related', bookId, order: 7 })

    // Without a book, the key is missing:
    for (const data of [{ name: 'Alone' }, { name: 'Alone', book: null }]) {
      const errors = await getErrors(insert(data))
      expect(errors.bookId[0].message).toBe('is required')
    }
    // Only graphs save relations:
    const plain = await getErrors(
      insert({ name: 'Plain', book: { id: bookId } }, false)
    )
    expect(plain.bookId[0].message).toBe('is required')

    // Keys that the data sets are still checked:
    for (const key of [null, 'first']) {
      const errors = await getErrors(
        insert({ name: 'Keyed', book: { id: bookId }, bookId: key })
      )
      expect(errors.bookId[0].message).toBe('must be a whole number')
    }
  })

  it('takes the keys of owned records from their owners', async () => {
    const id = await insertRecord(
      adapter,
      adapter.db,
      Book,
      { ...book, editions: [{ name: 'Owned' }] },
      { graph: true }
    )
    const [stored] = await adapter.db
      .select()
      .from(editions)
      .where(eq(editions.bookId, id))
    // The defaults of rules apply as in other inserts:
    expect(stored).toMatchObject({ name: 'Owned', order: 7 })
  })

  it('gives the adapters of a model their own validators', async () => {
    const other = createAdapter()
    const otherApp = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: { covers: { type: 'disk', path: storageDir } }
      },
      adapters: { main: other }
    })
    await otherApp.setup()
    for (const current of [adapter, other, adapter]) {
      await getErrors(
        insertRecord(current, current.db, Edition, {
          name: 'Draft',
          bookId: 1
        })
      )
      expect(adapters.at(-1)).toBe(current)
    }
  })

  it('refuses assets of storages that the app does not have', async () => {
    const Illustrated = defineModel({
      schema,
      table: 'editions',
      assets: { cover: { storage: 'illustrations' } }
    })
    const missingAdapter = createDrizzleAdapter({
      models: { Illustrated },
      database: relations => drizzle({ client, relations })
    })
    const bareApp = new Application({
      config: { log: false },
      adapters: { main: missingAdapter }
    })
    await expect(bareApp.setup()).rejects.toThrow(
      `Unknown storage of the assets 'cover' of the model 'Illustrated': ` +
      `'illustrations'.`
    )
  })
})

describe('Columns that saves fill in', () => {
  let client: TestClient
  let adapter: DrizzleAdapter

  const Proof = defineModel({
    schema,
    table: 'proofs',
    timestamps: true,
    properties: { revision: { version: true } }
  })
  // The version is the time of the last change:
  const DatedProof = defineModel({
    schema,
    table: 'proofs',
    properties: { updatedAt: { version: true } }
  })
  const SignedProof = defineModel({
    schema,
    table: 'proofs',
    timestamps: true,
    properties: {
      revision: { version: true },
      createdAt: { required: true }
    }
  })
  // The orders that own those that follow them up:
  const Order = defineModel({
    schema,
    table: 'orders',
    timestamps: true,
    relations: r => ({
      previousOrder: r.one.orders({
        from: r.orders.previousOrderNumber,
        to: r.orders.orderNumber
      }),
      followUps: r.many.orders({
        from: r.orders.orderNumber,
        to: r.orders.previousOrderNumber
      })
    }),
    ownedRelations: ['followUps']
  })
  const past = '2020-01-01T00:00:00.000Z'

  const insert = async (model: typeof Proof, data: Row) => {
    const id = await insertRecord(adapter, adapter.db, model, data)
    const [stored] = await adapter.db
      .select()
      .from(proofs)
      .where(eq(proofs.id, id))
    return stored
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Proof, DatedProof, SignedProof, Order },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  afterAll(async () => {
    await client.close()
  })

  it('does not require the timestamps and the version', async () => {
    const stored = await insert(Proof, { text: 'First proof' })
    expect(stored.revision).toBe(1)
    expect(stored.createdAt).toBeInstanceOf(Date)
    expect(stored.updatedAt).toStrictEqual(stored.createdAt)
  })

  it('starts versions that are dates at the time of the insert', async () => {
    const start = Date.now()
    const stored = await insert(DatedProof, {
      text: 'Dated proof',
      revision: 3,
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    expect(stored.revision).toBe(3)
    expect(+stored.updatedAt).toBeGreaterThanOrEqual(start)

    // Other columns without defaults are still required:
    const error = await insertRecord(adapter, adapter.db, DatedProof, {
      text: 'Dated proof'
    }).catch(error => error)
    expect(Object.keys(error.errors)).toStrictEqual(['revision', 'createdAt'])
  })

  it('moves versions that are dates to the time of each change', async () => {
    const stored = await insert(DatedProof, {
      text: 'Dated proof',
      revision: 1,
      createdAt: past
    })
    const start = Date.now()
    await patchRecord(adapter, adapter.db, DatedProof, stored.id, {
      text: 'Changed proof'
    })
    const [patched] = await adapter.db
      .select()
      .from(proofs)
      .where(eq(proofs.id, stored.id))
    expect(patched.text).toBe('Changed proof')
    expect(+patched.updatedAt).toBeGreaterThanOrEqual(start)
  })

  it('takes the timestamps of inserts from the server only', async () => {
    const start = Date.now()
    const id = await insertRecord(
      adapter,
      adapter.db,
      Order,
      {
        orderNumber: 'A',
        createdAt: past,
        updatedAt: 'yesterday',
        followUps: [{ orderNumber: 'B', createdAt: 'never', updatedAt: past }]
      },
      { graph: true }
    )
    expect(id).toBeDefined()
    const stored = await adapter.db.select().from(orders)
    expect(stored).toHaveLength(2)
    for (const { createdAt, updatedAt } of stored) {
      expect(+createdAt).toBeGreaterThanOrEqual(start)
      expect(updatedAt).toStrictEqual(createdAt)
    }
  })

  it('takes the timestamps of patches from the server only', async () => {
    const created = new Date('2026-01-01T00:00:00.000Z')
    const [first, second] = await insertRows(adapter.db, orders, [
      { orderNumber: 'C', createdAt: created, updatedAt: created },
      {
        orderNumber: 'D',
        previousOrderNumber: 'C',
        createdAt: created,
        updatedAt: created
      }
    ])
    const start = Date.now()
    const timestamps = { createdAt: past, updatedAt: past }
    await patchRecord(
      adapter,
      adapter.db,
      Order,
      first.id,
      {
        state: 'paid',
        ...timestamps,
        followUps: [{ id: second.id, state: 'paid', ...timestamps }]
      },
      { graph: true }
    )
    const getOrders = () =>
      adapter.db
        .select()
        .from(orders)
        .where(inArray(orders.id, [first.id, second.id]))
    for (const { state, createdAt, updatedAt } of await getOrders()) {
      expect(state).toBe('paid')
      expect(createdAt).toStrictEqual(created)
      expect(+updatedAt).toBeGreaterThanOrEqual(start)
    }
    // Timestamps alone change nothing:
    const patched = await getOrders()
    await patchRecord(adapter, adapter.db, Order, first.id, timestamps)
    expect(await getOrders()).toStrictEqual(patched)
  })

  it('sets the timestamps of saves of the server too', async () => {
    const created = new Date('2026-01-01T00:00:00.000Z')
    const [{ id }] = await insertRows(adapter.db, orders, {
      orderNumber: 'E',
      createdAt: created,
      updatedAt: created
    })
    const start = Date.now()
    await patchRecord(
      adapter,
      adapter.db,
      Order,
      id,
      { state: 'paid', createdAt: new Date(past), updatedAt: new Date(past) },
      { fromClient: false }
    )
    const [stored] = await adapter.db
      .select()
      .from(orders)
      .where(eq(orders.id, id))
    expect(stored.createdAt).toStrictEqual(created)
    expect(+stored.updatedAt).toBeGreaterThanOrEqual(start)
  })

  // SQLite has no columns of these types:
  it.skipIf(isSQLiteTest)(
    'refuses versions that are neither integers nor timestamps',
    () => {
      expect(() =>
        defineModel({
          schema,
          table: 'proofs',
          properties: { text: { version: true } }
        })
      ).toThrow(
        `Invalid version column 'text' of type 'string' in the model of the ` +
        `table 'proofs'. Versions are integers or timestamps.`
      )
      // Numbers that aren't integers don't count up by one:
      expect(() =>
        defineModel({
          schema,
          table: 'printRuns',
          properties: { unitCost: { version: true } }
        })
      ).toThrow(
        `Invalid version column 'unitCost' of type 'number' in the model of ` +
        `the table 'printRuns'. Versions are integers or timestamps.`
      )
      expect(() =>
        defineModel({
          schema,
          table: 'printRuns',
          properties: { printedOn: { version: true } }
        })
      ).toThrow(`Invalid version column 'printedOn' of type 'string date'`)
      const dated = defineModel({
        schema,
        table: 'printRuns',
        properties: { approvedAt: { version: true } }
      })
      expect(dated.versionProperty).toBe('approvedAt')
    }
  )

  it('refuses models with more than one version property', () => {
    expect(() =>
      defineModel({
        schema,
        table: 'proofs',
        properties: {
          revision: { version: true },
          updatedAt: { version: true }
        }
      })
    ).toThrow(
      `Invalid version properties: revision, updatedAt in the model of the ` +
      `table 'proofs'. Only one property can be the version.`
    )
  })

  it('requires them where the rule says so', async () => {
    const error = await insertRecord(adapter, adapter.db, SignedProof, {
      text: 'Signed proof'
    }).catch(error => error)
    expect(Object.keys(error.errors)).toStrictEqual(['createdAt'])
    expect(error.errors.createdAt[0].message).toBe('is required')
  })
})

describe('The database of validate()', () => {
  let client: TestClient
  let otherClient: TestClient
  let adapter: DrizzleAdapter
  let send: ReturnType<typeof createClient>

  // What the `validate()` of the model received and found, for each save:
  const validations: { database: unknown; names: string[] }[] = []
  const UniqueGenre = defineModel({
    schema,
    table: 'genres',
    properties: {
      name: {
        async validate({ data, database }) {
          const taken = await database
            .select()
            .from(genres)
            .where(eq(genres.name, data))
          return taken.length > 0 ? ['is taken'] : []
        }
      }
    },
    async validate({ database }) {
      const stored = await database.select().from(genres)
      validations.push({
        database,
        names: stored.map((genre: Row) => genre.name)
      })
    }
  })

  const getNames = async () => {
    const stored = await adapter.db.select().from(genres)
    return stored.map((genre: Row) => genre.name)
  }

  const getErrors = async (insert: Promise<unknown>) => {
    const error: any = await insert.catch(error => error)
    return error.errors
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    otherClient = await createTestClient()
    await otherClient.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { UniqueGenre },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    const hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            model: UniqueGenre,
            path: 'genres',
            authorize: true,
            actions: {
              // Reserves a name before the genre is saved, in the transaction
              // of the request:
              post: async ({ database, next }) => {
                await database.insert(genres).values({ name: 'Reserved' })
                return next()
              }
            }
          })
        ]
      })
    )
    send = createClient(hono)
  })

  afterAll(async () => {
    await client.close()
    await otherClient.close()
  })

  it('is the transaction of the request', async () => {
    const taken = await send('POST', '/api/genres', { name: 'Reserved' })
    expect(taken.status).toBe(400)
    expect(taken.body.errors.name[0].message).toBe('is taken')
    // The transaction with the reserved name was rolled back:
    expect(await getNames()).toStrictEqual([])

    const created = await send('POST', '/api/genres', { name: 'Fantasy' })
    expect(created.status).toBe(201)
    expect(validations.at(-1)!.names).toStrictEqual(['Reserved'])
    expect(await getNames()).toStrictEqual(['Reserved', 'Fantasy'])
  })

  it('is the transaction that a save receives', async () => {
    await adapter.db.transaction(async (transaction: DrizzleDb) => {
      await transaction.insert(genres).values({ name: 'Drama' })
      const errors = await getErrors(
        insertRecord(adapter, transaction, UniqueGenre, { name: 'Drama' })
      )
      expect(errors.name[0].message).toBe('is taken')

      await insertRecord(adapter, transaction, UniqueGenre, { name: 'Satire' })
      const { database, names } = validations.at(-1)!
      expect(database).toBe(transaction)
      expect(names).toContain('Drama')
    })
  })

  it('is the database of the adapter in saves without a transaction', async () => {
    const errors = await getErrors(
      insertRecord(adapter, adapter.db, UniqueGenre, { name: 'Satire' })
    )
    expect(errors.name[0].message).toBe('is taken')

    await insertRecord(adapter, adapter.db, UniqueGenre, { name: 'Essay' })
    const { database } = validations.at(-1)!
    if (isPostgresTest) {
      expect(database).toBe(adapter.db)
    } else {
      // Saves always run in a transaction there:
      expect(database).not.toBe(adapter.db)
    }
  })

  // Each save has a transaction of its own on the other databases:
  it.runIf(isPostgresTest)(
    'is the own database of each of the saves that run at once',
    async () => {
      // PGlite has one connection, so another database stands for a second
      // transaction that is open at the same time:
      const other = drizzle({ client: otherClient })
      await adapter.db.insert(genres).values({ name: 'Crime' })
      await other.insert(genres).values({ name: 'Poetry' })

      const [crime, otherPoetry, poetry, otherCrime] = await Promise.allSettled(
        [
          insertRecord(adapter, adapter.db, UniqueGenre, { name: 'Crime' }),
          insertRecord(adapter, other, UniqueGenre, { name: 'Poetry' }),
          insertRecord(adapter, adapter.db, UniqueGenre, { name: 'Poetry' }),
          insertRecord(adapter, other, UniqueGenre, { name: 'Crime' })
        ]
      )
      for (const taken of [crime, otherPoetry]) {
        expect(taken).toMatchObject({
          status: 'rejected',
          reason: { errors: { name: [{ message: 'is taken' }] } }
        })
      }
      expect(poetry.status).toBe('fulfilled')
      expect(otherCrime.status).toBe('fulfilled')
      // The `validate()` of the model runs after those of its properties, when
      // the other save has started:
      const getFoundNames = (database: unknown) =>
        validations.slice(-2).find(saved => saved.database === database)?.names
      expect(getFoundNames(adapter.db)).toContain('Crime')
      expect(getFoundNames(other)).toStrictEqual(['Poetry'])
      const others = await other.select().from(genres)
      expect(others.map(genre => genre.name)).toStrictEqual(['Poetry', 'Crime'])
    }
  )
})
