import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq, like, sql } from 'drizzle-orm'
import { Application } from '@ditojs/app'
import { createDrizzleAdapter } from './adapter.ts'
import {
  Address,
  ddl,
  Genre,
  genres,
  Imprint,
  imprints,
  books,
  bookGenres,
  Book,
  editions,
  schema,
  OrderItem,
  Order,
  orderItems,
  orders
} from './test/demo-schema.ts'
import { findMany } from './loader.ts'
import { defineModel } from './model.ts'
import { setupModels } from './relations.ts'
import { serializeResult, serializeRow } from './serialize.ts'
import type { DrizzleDb, Row, Shape, Where } from './types.ts'
import {
  type TestClient,
  createTestClient,
  drizzle,
  execute
} from './test/database.ts'

// Editions that load their book, so that several rows share one book:
const EditionWithBook = defineModel({
  schema,
  table: 'editions',
  relations: r => ({
    book: r.one.books({
      from: r.editions.bookId,
      to: r.books.id
    })
  })
})

const models = {
  Book,
  Imprint,
  Genre,
  EditionWithBook,
  Order,
  OrderItem,
  Address
}

function createAdapter(client: TestClient) {
  return createDrizzleAdapter({
    models,
    database: relations => drizzle({ client, relations })
  })
}

describe('loader and serializer', () => {
  let client: TestClient
  let app: Application
  let adapter: ReturnType<typeof createAdapter>
  let db: DrizzleDb
  let storageDir: string
  let bookId: number
  let imprintId: number

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createAdapter(client)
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
      .values({ name: 'Swiss Classics' })
      .returning()
    imprintId = imprint.id
    const [book] = await db
      .insert(books)
      .values({
        isbn: 'isbn-dune',
        name: 'Dune',
        slug: 'dune',
        revision: [1, 0],
        internalNote: 'Not for clients',
        imprintId,
        documents: [{ key: 'manuscript.pdf', name: 'manuscript.pdf' }]
      })
      .returning()
    bookId = book.id
    await db.insert(editions).values([
      { bookId, name: 'Hardcover' },
      { bookId, name: 'Paperback' }
    ])
    const createdGenres = await db
      .insert(genres)
      .values([{ name: 'Crime' }, { name: 'Poetry' }, { name: 'Essay' }])
      .returning()
    await db.insert(bookGenres).values(
      // The order of the links differs from the order of the ids:
      [2, 0, 1].map((order, index) => ({
        bookId,
        genreId: createdGenres[index].id,
        order
      }))
    )

    // The items are not created in the order that they state:
    const [order] = await db
      .insert(orders)
      .values({ orderNumber: 'ORD-1' })
      .returning()
    await db.insert(orders).values({
      orderNumber: 'ORD-2',
      previousOrderNumber: 'ORD-1'
    })
    await db.insert(orderItems).values([
      { orderId: order.id, name: 'Second', price: 20, order: 2 },
      { orderId: order.id, name: 'First', price: 10, order: 1 }
    ])
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('formats a row once that several parents share', async () => {
    const rows = (await findMany(db, EditionWithBook, {
      shape: { with: { book: true } }
    })) as Row[]
    expect(rows.length).toBe(2)
    expect(rows[0].book).toBe(rows[1].book)

    // The output doesn't show how often a file was signed, so count the calls:
    const storage = app.getStorage('documents')!
    const { signAssetFile } = storage
    let count = 0
    storage.signAssetFile = file => {
      count++
      return signAssetFile.call(storage, file)
    }
    try {
      serializeResult(app, rows)
    } finally {
      storage.signAssetFile = signAssetFile
    }
    expect(count).toBe(1)
    const [file] = rows[0].book.documents
    expect(file.url).toBe(storage.getFileUrl(file))
    expect(file.signature).toBeTruthy()
  })

  it('leaves objects without a key as they are', () => {
    const row = serializeRow(app, Book, {
      id: 1,
      documents: [{}, null]
    })
    expect(row.documents).toStrictEqual([{}, null])
  })

  it('orders linked records by the columns of their link table', async () => {
    const getNames = async (direction: 'asc' | 'desc') => {
      const [book] = (await findMany(db, Book, {
        shape: {
          where: { id: bookId },
          with: { genres: { orderBy: { order: direction } } }
        }
      })) as Row[]
      return book.genres.map((genre: Row) => genre.name)
    }
    expect(await getNames('asc')).toStrictEqual(['Poetry', 'Essay', 'Crime'])
    expect(await getNames('desc')).toStrictEqual(['Crime', 'Essay', 'Poetry'])
  })

  it('loads the shape that a name stands for, at the root and in relations', async () => {
    const getItemNames = (order: Row) =>
      order.orderItems.map((item: Row) => item.name)

    const [byName] = (await findMany(db, Order, {
      shape: 'ordered'
    })) as Row[]
    expect(getItemNames(byName)).toStrictEqual(['First', 'Second'])

    const [inRelation] = (await findMany(db, Order, {
      shape: {
        where: { orderNumber: 'ORD-1' },
        with: { orderItems: 'ordered' }
      }
    })) as Row[]
    expect(getItemNames(inRelation)).toStrictEqual(['First', 'Second'])

    await expect(findMany(db, Order, { shape: 'nope' })).rejects.toThrow(
      /Unknown shape of the model 'Order': 'nope'/
    )
  })

  it('loads SQL properties only where properties name them, at the root and in relations', async () => {
    const [named] = (await findMany(db, Book, {
      shape: {
        where: { id: bookId },
        properties: { id: true, editionCount: true },
        with: {
          imprint: { properties: { id: true, bookCount: true } }
        }
      }
    })) as Row[]
    expect(named).toStrictEqual({
      id: bookId,
      editionCount: 2,
      imprint: { id: imprintId, bookCount: 1 }
    })

    const [unnamed] = (await findMany(db, Book, {
      shape: { where: { id: bookId }, with: { imprint: true } }
    })) as Row[]
    expect(!('editionCount' in unnamed)).toBeTruthy()
    expect(!('bookCount' in unnamed.imprint)).toBeTruthy()
  })

  it('computes values from their depends, which stay out unless asked for', async () => {
    const getRow = async (properties: Record<string, true>) =>
      (
        (await findMany(db, Book, {
          shape: { where: { id: bookId }, properties }
        })) as Row[]
      )[0]

    expect(await getRow({ id: true, fullName: true })).toStrictEqual({
      id: bookId,
      fullName: 'Dune 1.0'
    })
    expect(await getRow({ fullName: true, name: true })).toStrictEqual({
      name: 'Dune',
      fullName: 'Dune 1.0'
    })
  })

  it('loads the relations that properties depend on, and removes them unless asked for', async () => {
    const getOrder = async (shape: Shape) =>
      (
        (await findMany(db, Order, {
          shape: { where: { orderNumber: 'ORD-1' }, ...shape }
        })) as Row[]
      )[0]

    const depended = await getOrder({
      properties: { orderNumber: true, itemCount: true }
    })
    expect(depended).toStrictEqual({ orderNumber: 'ORD-1', itemCount: 2 })

    const asked = await getOrder({
      properties: { orderNumber: true, itemCount: true },
      with: { orderItems: { properties: { name: true } } }
    })
    expect(asked.itemCount).toBe(2)
    expect(asked.orderItems.length).toBe(2)

    // Also in relations, where the orders are found through others:
    const [follow] = (await findMany(db, Order, {
      shape: {
        where: { orderNumber: 'ORD-2' },
        properties: { orderNumber: true },
        with: {
          previousOrder: { properties: { orderNumber: true, itemCount: true } }
        }
      }
    })) as Row[]
    expect(follow.previousOrder).toStrictEqual({
      orderNumber: 'ORD-1',
      itemCount: 2
    })
  })

  it('refuses properties that are named like columns, or neither have sql nor get', () => {
    expect(() =>
      defineModel({
        schema,
        table: 'books',
        // @ts-expect-error: columns take rules, not `sql`.
        properties: { name: { sql: () => sql<string>`'x'` } }
      })
    ).toThrow(
      /property 'name' of the model of the table 'books' is named like a column/
    )
    expect(() =>
      defineModel({
        schema,
        table: 'books',
        // @ts-expect-error: other properties need `sql` or `get`.
        properties: { state: { enum: ['open'] } }
      })
    ).toThrow(/property 'state'.*add `sql` or `get`/)
  })

  it('refuses depends that are no column, property or relation', () => {
    const Typo = defineModel({
      schema,
      table: 'imprints',
      properties: { label: { depends: ['nope'], get: () => 'x' } }
    })
    expect(() => setupModels({ Typo })).toThrow(
      /property 'label' of the model 'Typo' depends on 'nope'/
    )
  })

  it('refuses relations among the properties of shapes', async () => {
    // Relations are loaded through `with`, or as what properties depend on:
    await expect(
      findMany(db, EditionWithBook, {
        shape: { properties: { id: true, book: true } }
      })
    ).rejects.toThrow(/Unknown property of the model 'EditionWithBook': 'book'/)
  })

  it('computes properties of shapes with a query as well', async () => {
    const [row] = (await findMany(db, Book, {
      shape: {
        properties: { id: true, fullName: true },
        query: database =>
          database
            .select({
              id: books.id,
              name: books.name,
              revision: books.revision
            })
            .from(books)
      }
    })) as Row[]
    expect(row).toStrictEqual({ id: bookId, fullName: 'Dune 1.0' })
  })

  it('finds no records with an empty OR or NOT, and all without conditions', async () => {
    const count = async (where: Where) =>
      ((await findMany(db, Book, { shape: { where } })) as Row[]).length
    expect(await count({ OR: [] })).toBe(0)
    expect(await count({ NOT: {} })).toBe(0)
    expect(await count({ AND: [] })).toBe(1)
    expect(await count({ NOT: { OR: [] } })).toBe(1)
    expect(await count({ NOT: { AND: [] } })).toBe(0)
  })

  it('refuses computed values that depend on each other in a cycle', () => {
    const setup = (depends: Record<string, string[]>) =>
      setupModels({
        Cyclic: defineModel({
          schema,
          table: 'books',
          properties: Object.fromEntries(
            Object.entries(depends).map(([name, names]) => [
              name,
              { depends: names, get: () => name }
            ])
          )
        })
      })
    expect(() =>
      setup({ first: ['second'], second: ['third'], third: ['first'] })
    ).toThrow(
      /'Cyclic.first' -> 'Cyclic.second' -> 'Cyclic.third' -> 'Cyclic.first'/
    )
    expect(() => setup({ self: ['self'] })).toThrow(
      /'Cyclic.self' -> 'Cyclic.self'/
    )
    expect(() => setup({ first: ['second'], second: ['name'] })).not.toThrow()
  })

  it('sets up without models', () => {
    expect(setupModels({})).toStrictEqual({})
  })

  it('loads relations on columns other than ids, in both directions', async () => {
    const [second] = (await findMany(db, Order, {
      shape: {
        where: { orderNumber: 'ORD-2' },
        with: { previousOrder: true, followUps: true }
      }
    })) as Row[]
    expect(second.previousOrder.orderNumber).toBe('ORD-1')
    expect(second.followUps).toStrictEqual([])

    const [first] = (await findMany(db, Order, {
      shape: {
        where: { orderNumber: 'ORD-1' },
        with: { previousOrder: true, followUps: true }
      }
    })) as Row[]
    expect(first.previousOrder).toBe(null)
    expect(
      first.followUps.map((order: Row) => order.orderNumber)
    ).toStrictEqual(
      ['ORD-2']
    )
  })

  it('loads the extras of join tables where the properties of the related records name them', async () => {
    const getCategories = async (shape: Shape | true) => {
      const [book] = (await findMany(db, Book, {
        shape: {
          where: { id: bookId },
          with: { genres: shape }
        }
      })) as Row[]
      return book.genres as Row[]
    }

    const named = await getCategories({
      properties: { name: true, order: true },
      orderBy: { order: 'asc' }
    })
    expect(named.map(({ name, order }) => ({ name, order }))).toStrictEqual([
      { name: 'Poetry', order: 0 },
      { name: 'Essay', order: 1 },
      { name: 'Crime', order: 2 }
    ])

    for (const genre of await getCategories(true)) {
      expect(!('order' in genre)).toBeTruthy()
    }
  })

  it('loads no hidden columns unless the properties name them, and the serializer removes them', async () => {
    const getBook = async (shape: Shape) =>
      (
        (await findMany(db, Book, {
          shape: { where: { id: bookId }, ...shape }
        })) as Row[]
      )[0]

    expect(!('internalNote' in (await getBook({})))).toBeTruthy()

    const named = await getBook({
      properties: { id: true, internalNote: true }
    })
    expect(named.internalNote).toBe('Not for clients')
    expect(serializeRow(app, Book, named)).toStrictEqual({ id: bookId })
  })

  describe('with more records than Postgres takes parameters', () => {
    const count = 65536
    const where = { orderNumber: { like: 'BULK-%' } }

    beforeAll(async () => {
      await execute(
        db,
        sql`insert into orders (order_number)
          with recursive series(n) as (
            select 1 union all select n + 1 from series
              where n < cast(${count} as integer)
          )
          select 'BULK-' || n from series`
      )
    })

    afterAll(async () => {
      await db.delete(orders).where(like(orders.orderNumber, 'BULK-%'))
    })

    it('loads their relations', async () => {
      const [last] = await db
        .select()
        .from(orders)
        .where(eq(orders.orderNumber, `BULK-${count}`))
      await db
        .insert(orderItems)
        .values({ orderId: last.id, name: 'Last', price: 1 })

      const rows = (await findMany(db, Order, {
        shape: { where, with: { orderItems: true }, orderBy: { id: 'asc' } },
        maxRows: Infinity
      })) as Row[]
      expect(rows.length).toBe(count)
      expect(rows[0].orderItems).toEqual([])
      expect(rows.at(-1)!.orderItems.map((item: Row) => item.name)).toEqual([
        'Last'
      ])
    })

    it('narrows the records of a query', async () => {
      const rows = (await findMany(db, Order, {
        shape: { where, query: database => database.select().from(orders) },
        maxRows: Infinity
      })) as Row[]
      expect(rows.length).toBe(count)
    })
  })

  it('gives db.query of the adapter the relations of the models', async () => {
    const book = await adapter.db.query.books.findFirst({
      where: { id: bookId },
      with: { imprint: true, genres: true }
    })
    expect(book?.imprint?.name).toBe('Swiss Classics')
    expect(book?.genres.length).toBe(3)
  })
})
