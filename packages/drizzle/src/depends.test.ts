import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import {
  Book,
  ddl,
  Genre,
  Imprint,
  OrderItem,
  schema,
  books,
  bookGenres,
  editions,
  genres,
  orderItems,
  orders,
  printings
} from './test/demo-schema.ts'
import { findMany } from './loader.ts'
import { defineModel } from './model.ts'
import { setupModels } from './relations.ts'
import type { AnyModel, PropertyDefinition, Row, Shape } from './types.ts'

type Properties = Record<string, PropertyDefinition>

// Editions that load their book and printings:
function defineEdition(properties: Properties = {}) {
  return defineModel({
    schema,
    table: 'editions',
    relations: r => ({
      book: r.one.books({ from: r.editions.bookId, to: r.books.id }),
      printings: r.many.printings({
        from: r.editions.id,
        to: r.printings.editionId
      })
    }),
    properties
  })
}

// Printings that load their edition:
function definePrinting(properties: Properties = {}) {
  return defineModel({
    schema,
    table: 'printings',
    relations: r => ({
      edition: r.one.editions({
        from: r.printings.editionId,
        to: r.editions.id
      })
    }),
    properties
  })
}

// Orders that load their items, and the orders that follow them up:
function defineOrder(properties: Properties = {}) {
  return defineModel({
    schema,
    table: 'orders',
    relations: r => ({
      orderItems: r.many.orderItems({
        from: r.orders.id,
        to: r.orderItems.orderId
      }),
      followUps: r.many.orders({
        from: r.orders.orderNumber,
        to: r.orders.previousOrderNumber
      })
    }),
    properties
  })
}

// The models that the book relates to:
const base = { Book, Imprint, Genre }

const orderLabel = {
  depends: ['orderNumber', 'state'],
  get: (row: Row) => `${row.orderNumber} (${row.state})`
}

describe('depends on paths through relations', () => {
  let client: PGlite
  let queries: string[]

  // Sets up the models for each test, so that it fails on its own:
  function createDatabase(models: Record<string, AnyModel>) {
    const relations = setupModels(models)
    queries = []
    return drizzle({
      client,
      relations,
      logger: { logQuery: query => queries.push(query) }
    })
  }

  const getQueriesOf = (table: string) =>
    queries.filter(query => query.includes(`from "${table}"`))

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(ddl)
    const db = drizzle({ client })
    const [book] = await db
      .insert(books)
      .values({
        isbn: 'isbn-dune',
        name: 'Dune',
        slug: 'dune',
        revision: [1, 0],
        internalNote: 'Not for clients'
      })
      .returning()
    const [hardcover, paperback] = await db
      .insert(editions)
      .values([
        { bookId: book.id, name: 'Hardcover' },
        { bookId: book.id, name: 'Paperback' }
      ])
      .returning()
    await db.insert(printings).values([
      { editionId: hardcover.id, name: 'First printing' },
      { editionId: hardcover.id, name: 'Second printing' },
      { editionId: paperback.id, name: 'Reprint' }
    ])
    const [first, second] = await db
      .insert(orders)
      .values([
        { orderNumber: 'ORD-1' },
        { orderNumber: 'ORD-2', previousOrderNumber: 'ORD-1' },
        { orderNumber: 'ORD-3', previousOrderNumber: 'ORD-1' },
        { orderNumber: 'ORD-4', state: 'paid' }
      ])
      .returning()
    await db.insert(orderItems).values([
      { orderId: first.id, name: 'Poster', price: 20 },
      { orderId: first.id, name: 'Print', price: 10 },
      { orderId: second.id, name: 'Sticker', price: 1 }
    ])
    // The genres are only there for the model of books:
    const [genre] = await db
      .insert(genres)
      .values({ name: 'Crime' })
      .returning()
    await db.insert(bookGenres).values({ bookId: book.id, genreId: genre.id })
  })

  afterAll(async () => {
    await client.close()
  })

  async function find(
    db: ReturnType<typeof createDatabase>,
    model: AnyModel,
    shape: Shape
  ) {
    return (await findMany(db, model, { shape })) as Row[]
  }

  it('loads only the column of a path that ends two relations away', async () => {
    const keys: Record<string, string[]> = {}
    const Printing = definePrinting({
      bookName: {
        depends: ['edition.book.name'],
        get: row => {
          keys.edition = Object.keys(row.edition).sort()
          keys.book = Object.keys(row.edition.book)
          return row.edition.book.name
        }
      }
    })
    const db = createDatabase({ Printing, Edition: defineEdition(), ...base })
    const rows = await find(db, Printing, {
      properties: { id: true, bookName: true },
      orderBy: { id: 'asc' }
    })
    expect(rows.map(row => row.bookName)).toStrictEqual([
      'Dune',
      'Dune',
      'Dune'
    ])
    // Neither relation is left, and the book has only what the getter asked
    // for, while the edition has the key of the book:
    expect(Object.keys(rows[0]).sort()).toStrictEqual(['bookName', 'id'])
    expect(keys).toStrictEqual({ edition: ['book', 'bookId'], book: ['name'] })
  })

  it('loads the default columns of a path that ends at a relation', async () => {
    let keys: string[] = []
    const Printing = definePrinting({
      editionKeys: {
        depends: ['edition'],
        get: row => (keys = Object.keys(row.edition).sort())
      }
    })
    const db = createDatabase({ Printing, Edition: defineEdition(), ...base })
    const [row] = await find(db, Printing, {
      properties: { editionKeys: true }
    })
    expect(keys).toStrictEqual(['bookId', 'cover', 'id', 'name', 'order'])
    expect(Object.keys(row)).toStrictEqual(['editionKeys'])

    // Also if the shape asks for less of the relation, which it then gets:
    const [narrow] = await find(db, Printing, {
      properties: { editionKeys: true },
      with: { edition: { properties: { name: true } } }
    })
    expect(keys).toStrictEqual(['bookId', 'cover', 'id', 'name', 'order'])
    expect(Object.keys(narrow.edition)).toStrictEqual(['name'])
  })

  it('computes the properties of related records that a path ends at', async () => {
    const Printing = definePrinting({
      bookLabel: {
        depends: ['edition.book.fullName'],
        get: row => row.edition.book.fullName
      }
    })
    const db = createDatabase({ Printing, Edition: defineEdition(), ...base })
    const [printing] = await find(db, Printing, {
      properties: { bookLabel: true },
      orderBy: { id: 'asc' }
    })
    expect(printing).toStrictEqual({ bookLabel: 'Dune 1.0' })

    // Through a relation to the same model, whose property depends on its own
    // columns:
    const Order = defineOrder({
      label: orderLabel,
      followUpLabels: {
        depends: ['followUps.label'],
        get: row => row.followUps.map((followUp: Row) => followUp.label)
      }
    })
    const orderDb = createDatabase({ Order, OrderItem })
    const [order] = await find(orderDb, Order, {
      where: { orderNumber: 'ORD-1' },
      properties: { orderNumber: true, followUpLabels: true }
    })
    expect(order).toStrictEqual({
      orderNumber: 'ORD-1',
      followUpLabels: ['ORD-2 (open)', 'ORD-3 (open)']
    })
  })

  it('gives the getter an array for a path through a to-many relation', async () => {
    const Order = defineOrder({
      itemNames: {
        depends: ['orderItems.name'],
        get: row => row.orderItems.map((item: Row) => item.name).sort()
      }
    })
    const db = createDatabase({ Order, OrderItem })
    const rows = await find(db, Order, {
      properties: { orderNumber: true, itemNames: true },
      orderBy: { orderNumber: 'asc' }
    })
    expect(rows.slice(0, 2)).toStrictEqual([
      { orderNumber: 'ORD-1', itemNames: ['Poster', 'Print'] },
      { orderNumber: 'ORD-2', itemNames: ['Sticker'] }
    ])
    expect(rows[3]).toStrictEqual({ orderNumber: 'ORD-4', itemNames: [] })
  })

  it('merges the paths with what the shape asks of a relation', async () => {
    const seen: Record<string, string[]> = {}
    const Order = defineOrder({
      itemNames: {
        depends: ['orderItems.name'],
        get: row => {
          seen.items = Object.keys(row.orderItems[0]).sort()
          return row.orderItems.map((item: Row) => item.name).sort()
        }
      }
    })
    const Edition = defineEdition({
      bookNote: {
        depends: ['book.internalNote'],
        get: row => row.book.internalNote
      }
    })
    const orderDb = createDatabase({ Order, OrderItem })
    const where = { orderNumber: 'ORD-1' }

    // Loaded once with the key and the name, and the result has only the key:
    const [asked] = await find(orderDb, Order, {
      where,
      properties: { itemNames: true },
      with: { orderItems: { properties: { id: true }, orderBy: { id: 'asc' } } }
    })
    expect(seen.items).toStrictEqual(['id', 'name'])
    expect(asked.itemNames).toStrictEqual(['Poster', 'Print'])
    expect(
      asked.orderItems.map((item: Row) => Object.keys(item))
    ).toStrictEqual(
      [['id'], ['id']]
    )
    expect(getQueriesOf('order_items').length).toBe(1)

    // Asked with the default columns, the result has those and nothing more:
    const editionDb = createDatabase({
      Edition,
      Printing: definePrinting(),
      ...base
    })
    const [withBook] = await find(editionDb, Edition, {
      properties: { bookNote: true },
      with: { book: true }
    })
    expect(withBook.bookNote).toBe('Not for clients')
    expect(Object.keys(withBook.book).sort()).toStrictEqual(
      Object.keys(Book.columns)
        .filter(key => !Book.hidden.includes(key))
        .sort()
    )

    // Not asked for, the relation is not in the result:
    const [withoutBook] = await find(editionDb, Edition, {
      properties: { bookNote: true }
    })
    expect(withoutBook).toStrictEqual({ bookNote: 'Not for clients' })
  })

  it('loads a relation once for several paths and properties', async () => {
    const Order = defineOrder({
      itemNames: {
        depends: ['orderItems.name'],
        get: row => row.orderItems.map((item: Row) => item.name).sort()
      },
      itemTotal: {
        depends: ['orderItems.price'],
        get: row =>
          row.orderItems.reduce((sum: number, item: Row) => sum + item.price, 0)
      },
      itemSummary: {
        depends: ['itemNames', 'itemTotal', 'orderItems.id'],
        get: row => `${row.itemNames.join(', ')}: ${row.itemTotal}`
      }
    })
    const db = createDatabase({ Order, OrderItem })
    const rows = await find(db, Order, {
      properties: { orderNumber: true, itemNames: true, itemTotal: true },
      orderBy: { orderNumber: 'asc' }
    })
    expect(rows[0]).toStrictEqual({
      orderNumber: 'ORD-1',
      itemNames: ['Poster', 'Print'],
      itemTotal: 30
    })
    expect(rows.length).toBe(4)
    // One query for the orders, and one for the items of all of them:
    expect(queries.length).toBe(2)
    expect(getQueriesOf('order_items').length).toBe(1)

    queries.length = 0
    const [summary] = await find(db, Order, {
      where: { orderNumber: 'ORD-1' },
      properties: { itemSummary: true }
    })
    expect(summary).toStrictEqual({ itemSummary: 'Poster, Print: 30' })
    expect(getQueriesOf('order_items').length).toBe(1)
  })

  it('loads and removes paths of properties that are loaded in relations', async () => {
    const Printing = definePrinting({
      bookName: {
        depends: ['edition.book.name'],
        get: row => row.edition.book.name
      }
    })
    const Edition = defineEdition()
    const db = createDatabase({ Printing, Edition, ...base })
    const [edition] = await find(db, Edition, {
      where: { name: 'Hardcover' },
      properties: { name: true },
      with: {
        printings: {
          properties: { name: true, bookName: true },
          orderBy: { id: 'asc' }
        }
      }
    })
    expect(edition).toStrictEqual({
      name: 'Hardcover',
      printings: [
        { name: 'First printing', bookName: 'Dune' },
        { name: 'Second printing', bookName: 'Dune' }
      ]
    })
  })

  it('loads paths for the rows of a query', async () => {
    const Printing = definePrinting({
      bookName: {
        depends: ['edition.book.name'],
        get: row => row.edition.book.name
      }
    })
    const db = createDatabase({ Printing, Edition: defineEdition(), ...base })
    const rows = await find(db, Printing, {
      properties: { id: true, bookName: true },
      query: database =>
        database
          .select({ id: printings.id, editionId: printings.editionId })
          .from(printings)
          .orderBy(printings.id)
    })
    expect(rows.length).toBe(3)
    expect(rows[0]).toStrictEqual({ id: rows[0].id, bookName: 'Dune' })
  })

  it('loads related records for properties that depend on nothing', async () => {
    const Printing = definePrinting({
      editionKind: {
        depends: ['edition.kind'],
        get: row => row.edition.kind
      }
    })
    const Edition = defineEdition({ kind: { get: () => 'edition' } })
    const db = createDatabase({ Printing, Edition, ...base })
    const [printing] = await find(db, Printing, {
      properties: { editionKind: true }
    })
    expect(printing).toStrictEqual({ editionKind: 'edition' })
  })

  it('loads paths through join tables, also merged with the shape', async () => {
    const BookWithGenres = defineModel({
      schema,
      table: 'books',
      relations: r => ({
        genres: r.many.genres({
          from: r.books.id.through(r.bookGenres.bookId),
          to: r.genres.id.through(r.bookGenres.genreId)
        })
      }),
      properties: {
        genreNames: {
          depends: ['genres.name'],
          get: row => row.genres.map((genre: Row) => genre.name)
        }
      }
    })
    const db = createDatabase({ BookWithGenres, Genre })
    const [book] = await find(db, BookWithGenres, {
      properties: { genreNames: true }
    })
    expect(book).toStrictEqual({ genreNames: ['Crime'] })

    queries = []
    const [merged] = await find(db, BookWithGenres, {
      properties: { genreNames: true },
      with: { genres: { properties: { id: true, order: true } } }
    })
    expect(merged.genreNames).toStrictEqual(['Crime'])
    expect(merged.genres.map(Object.keys)).toStrictEqual([['id', 'order']])
    expect(getQueriesOf('genres').length).toBe(1)
  })

  describe('at setup', () => {
    const getProblem =
      (properties: Properties, models = {}) =>
      () =>
        setupModels({
          Printing: definePrinting(properties),
          Edition: defineEdition(),
          ...base,
          ...models
        })

    it('refuses segments that are unknown or no relations', () => {
      expect(
        getProblem({ x: { depends: ['edition.nope'], get: () => 1 } })
      ).toThrow(
        /property 'x' of the model 'Printing' depends on 'edition.nope': 'nope' is no column, property or relation of the model 'Edition'/
      )
      expect(
        getProblem({ x: { depends: ['nope.name'], get: () => 1 } })
      ).toThrow(/depends on 'nope.name': 'nope' is no relation/)
      expect(
        getProblem({ x: { depends: ['name.length'], get: () => 1 } })
      ).toThrow(
        /depends on 'name.length': 'name' is no relation of the model 'Printing'/
      )
    })

    it('refuses the columns of join tables', () => {
      const BookWithGenres = defineModel({
        schema,
        table: 'books',
        relations: r => ({
          genres: r.many.genres({
            from: r.books.id.through(r.bookGenres.bookId),
            to: r.genres.id.through(r.bookGenres.genreId)
          })
        }),
        properties: { x: { depends: ['genres.order'], get: () => 1 } }
      })
      expect(() => setupModels({ BookWithGenres, Genre })).toThrow(
        /property 'x' of the model 'BookWithGenres' depends on 'genres.order': 'order' is a column of the join table of 'genres'/
      )
    })

    it('refuses cycles across models, but not relations to the same model', () => {
      expect(
        getProblem(
          { a: { depends: ['edition.b'], get: () => 1 } },
          {
            Edition: defineEdition({
              b: { depends: ['printings.a'], get: () => 1 }
            })
          }
        )
      ).toThrow(/'Printing.a' -> 'Edition.b' -> 'Printing.a'/)
      expect(() =>
        setupModels({
          Order: defineOrder({
            label: orderLabel,
            followUpLabels: { depends: ['followUps.label'], get: () => 1 }
          }),
          OrderItem
        })
      ).not.toThrow()
      expect(() =>
        setupModels({
          Order: defineOrder({
            label: { depends: ['followUps.label'], get: () => 1 }
          }),
          OrderItem
        })
      ).toThrow(/'Order.label' -> 'Order.label'/)
    })
  })
})
