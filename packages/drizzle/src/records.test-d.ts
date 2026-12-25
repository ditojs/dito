import { describe, expectTypeOf, it } from 'vitest'
import { sql } from 'drizzle-orm'
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import {
  defineModel,
  fetchRecord,
  fetchRecords,
  insertRecord,
  patchRecord,
  validateRecord,
  type Database,
  type Model,
  type ModelHooks,
  type ModelShapes,
  type RecordData,
  type RecordOf,
  type Shape,
  type Where
} from './index.ts'
import type { Row } from './types.ts'

// NOTE: These tests share a program with those of all dialects, so they have no
// registration. `tests/types/drizzle` tests what depends on one.

const books = pgTable('books', {
  id: serial().primaryKey(),
  name: text().notNull(),
  secret: text(),
  authorId: integer().notNull()
})
const authors = pgTable('authors', {
  id: serial().primaryKey(),
  name: text().notNull()
})
const genres = pgTable('genres', {
  id: serial().primaryKey(),
  name: text().notNull()
})
const bookGenres = pgTable('book_genres', {
  bookId: integer().notNull(),
  genreId: integer().notNull(),
  isMain: boolean().notNull()
})
const sales = pgTable('sales', {
  id: serial().primaryKey(),
  kind: text({ enum: ['shop', 'fair'] }).notNull(),
  amount: integer(),
  soldAt: timestamp({ mode: 'date' }).notNull()
})
const countries = pgTable('countries', {
  code: text().primaryKey(),
  id: integer()
})
const schema = { books, authors, genres, bookGenres, sales, countries }

const wideShape: Shape = { properties: { id: true } }
const exactShape = { properties: { id: true } } satisfies Shape

const Book = defineModel({
  schema,
  table: 'books',
  relations: r => ({
    author: r.one.authors({ from: r.books.authorId, to: r.authors.id }),
    requiredAuthor: r.one.authors({
      from: r.books.authorId,
      to: r.authors.id,
      optional: false
    }),
    genres: r.many.genres({
      from: r.books.id.through(r.bookGenres.bookId),
      to: r.genres.id.through(r.bookGenres.genreId)
    })
  }),
  properties: {
    name: { minLength: 1 },
    secret: { hidden: true },
    nameLength: { sql: table => sql<number>`length(${table.name})` },
    unknownValue: { sql: () => sql`1` },
    label: { depends: ['name'], get: row => `${row.name}!` }
  },
  shapes: {
    tiny: { properties: { id: true } },
    computed: {
      properties: { nameLength: true, unknownValue: true, label: true }
    },
    withGenres: { properties: { id: true }, with: { genres: 'tiny' } },
    lazy: () => ({ properties: { id: true, secret: true } }),
    lazyWithGenres: () => ({ with: { genres: 'tiny' } }),
    custom: { query: async () => [] }
  }
})

type BookRecord = { id: number; name: string; authorId: number }

declare const anyModel: Model
declare const partialModel: Model<typeof books>
declare const condition: boolean

describe('Drizzle models', () => {
  it('keeps the names in shapes', () => {
    expectTypeOf(Book.shapes.withGenres.with.genres).toEqualTypeOf<'tiny'>()
  })

  it('takes typed models as any model', () => {
    expectTypeOf(Book).toExtend<Model>()
    expectTypeOf({ Book }).toExtend<Record<string, Model>>()
  })

  it('takes all ways to write shapes', async () => {
    const Author = defineModel({
      schema,
      table: 'authors',
      relations: r => ({
        books: r.many.books({ from: r.authors.id, to: r.books.authorId })
      }),
      shapes: {
        tiny: { properties: { id: true } },
        wide: wideShape,
        lazyWide: () => wideShape,
        spread: { ...(condition && exactShape) },
        either: condition ? exactShape : { properties: { name: true } },
        ordered: () => ({ orderBy: { id: 'asc' } }),
        lazyWith: () => ({ with: { books: true } }),
        nested: () => ({ with: { books: { properties: { id: true } } } }),
        custom: { query: async database => database.select() }
      }
    })
    type AuthorRecord = { id: number; name: string }
    expectTypeOf(await fetchRecord(Author, 1, 'tiny')).toEqualTypeOf<{
      id: number
    }>()
    expectTypeOf(await fetchRecord(Author, 1, 'wide')).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(Author, 1, 'lazyWide')).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(Author, 1, 'spread')).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(Author, 1, 'either')).toEqualTypeOf<
      { id: number } | { name: string }
    >()
    expectTypeOf(
      await fetchRecord(Author, 1, 'ordered')
    ).toEqualTypeOf<AuthorRecord>()
    expectTypeOf(await fetchRecord(Author, 1, 'lazyWith')).toEqualTypeOf<
      AuthorRecord & { books: Row[] } extends infer T
        ? { [K in keyof T]: T[K] }
        : never
    >()
    const nested = await fetchRecord(Author, 1, 'nested')
    expectTypeOf(nested.books).toEqualTypeOf<Row[]>()
    expectTypeOf(await fetchRecord(Author, 1, 'custom')).toEqualTypeOf<Row>()
  })

  it('takes shapes whose names it can not know', async () => {
    const shapes: ModelShapes = { tiny: { properties: { id: true } } }
    const Genre = defineModel({ schema, table: 'genres', shapes })
    expectTypeOf(await fetchRecord(Genre, 1, 'tiny')).toEqualTypeOf<Row>()
  })

  it('hides columns unless the rule says for sure that they are not', async () => {
    const properties = { secret: { hidden: true } }
    const Hidden = defineModel({ schema, table: 'books', properties })
    expectTypeOf(await fetchRecord(Hidden, 1)).toEqualTypeOf<BookRecord>()
    const Shown = defineModel({
      schema,
      table: 'books',
      properties: { secret: { hidden: false } }
    })
    expectTypeOf(await fetchRecord(Shown, 1)).toHaveProperty('secret')
  })

  it('refuses unknown names in shapes', () => {
    // One model for each, since TypeScript doesn't report all errors at once.
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown property.
      shapes: { broken: { properties: { nope: true } } }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown property.
      shapes: { broken: () => ({ properties: { nope: true } }) }
    })
    defineModel({
      schema,
      table: 'books',
      relations: r => ({
        author: r.one.authors({ from: r.books.authorId, to: r.authors.id })
      }),
      shapes: {
        known: { with: { author: true } },
        // @ts-expect-error Unknown relation.
        broken: { with: { nope: true } }
      }
    })
  })

  it('refuses unknown options in shapes', () => {
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown direction.
      shapes: { broken: () => ({ orderBy: { id: 'ascending' } }) }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown option.
      shapes: { broken: () => ({ propertes: { id: true }, where: {} }) }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error No shape.
      shapes: { broken: 'tiny' }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Properties are only `true`.
      shapes: { broken: { properties: { id: false } } }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown option.
      shapes: { broken: { propertes: { id: true }, orderBy: { id: 'asc' } } }
    })
    defineModel({
      schema,
      table: 'books',
      relations: r => ({
        author: r.one.authors({ from: r.books.authorId, to: r.authors.id })
      }),
      // @ts-expect-error Unknown option.
      shapes: { broken: { with: { author: { propertes: { id: true } } } } }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown direction.
      shapes: { broken: { orderBy: { id: 'ascending' } } }
    })
  })

  it('refuses unknown names in properties', () => {
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown keyword.
      properties: { name: { minLenght: 1 } }
    })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error No column, and nothing that computes it.
      properties: { nope: { hidden: true } }
    })
  })
})

describe('Drizzle records', () => {
  it('has all columns that are not hidden without `properties`', async () => {
    const record = await fetchRecord(Book, 1)
    expectTypeOf(record).not.toBeAny()
    expectTypeOf(record).toEqualTypeOf<BookRecord>()
    expectTypeOf(await fetchRecord(Book, 1, {})).toEqualTypeOf<BookRecord>()
    expectTypeOf(
      await fetchRecord(Book, 1, undefined, {})
    ).toEqualTypeOf<BookRecord>()
    expectTypeOf(
      await fetchRecord(Book, 1, { where: { id: 1 } })
    ).toEqualTypeOf<BookRecord>()
    expectTypeOf(await fetchRecords(Book)).toEqualTypeOf<BookRecord[]>()
  })

  it('has exactly the `properties` of the shape', async () => {
    expectTypeOf(await fetchRecord(Book, 1, 'tiny')).toEqualTypeOf<{
      id: number
    }>()
    expectTypeOf(
      await fetchRecord(Book, 1, { properties: { id: true, secret: true } })
    ).toEqualTypeOf<{ id: number; secret: string | null }>()
    expectTypeOf(
      await fetchRecords(Book, 'tiny', { limit: 1 })
    ).toEqualTypeOf<{ id: number }[]>()
  })

  it('has computed properties', async () => {
    const record = await fetchRecord(Book, 1, 'computed')
    expectTypeOf(record).toEqualTypeOf<{
      nameLength: number
      unknownValue: unknown
      label: string
    }>()
    expectTypeOf(record.label).not.toBeAny()
  })

  it('has what shapes in functions return', async () => {
    expectTypeOf(await fetchRecord(Book, 1, 'lazy')).toEqualTypeOf<{
      id: number
      secret: string | null
    }>()
    // Functions don't keep the names in their `with`:
    const { genres } = await fetchRecord(Book, 1, 'lazyWithGenres')
    expectTypeOf(genres).toEqualTypeOf<Row[]>()
  })

  it('is untyped where the shape does not tell', async () => {
    expectTypeOf(await fetchRecord(Book, 1, 'custom')).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(Book, 1, wideShape)).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(Book, 1, exactShape)).toEqualTypeOf<{
      id: number
    }>()
    expectTypeOf(
      await fetchRecord(Book, 1, { ...(condition && exactShape) })
    ).toEqualTypeOf<Row>()
  })

  it('is untyped where the model does not tell', async () => {
    expectTypeOf(await fetchRecord(anyModel, 1, 'any')).toEqualTypeOf<Row>()
    expectTypeOf(
      await fetchRecord(anyModel, 1, { properties: { any: true } })
    ).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecord(partialModel, 1)).toEqualTypeOf<Row>()
  })

  it('are untyped for models of the type `any`', async () => {
    const model: any = anyModel
    expectTypeOf(await fetchRecord(model, 1, 'any')).toEqualTypeOf<Row>()
    expectTypeOf(
      await fetchRecords(model, { properties: { any: true } })
    ).toEqualTypeOf<Row[]>()
    expectTypeOf(
      await fetchRecord(model, 1, { with: { any: { with: { any: true } } } })
    ).toEqualTypeOf<Row>()
  })

  it('has untyped related records without a registration', async () => {
    expectTypeOf(await fetchRecord(Book, 1, 'withGenres')).toEqualTypeOf<{
      id: number
      genres: Row[]
    }>()
    const { author, requiredAuthor, genres } = await fetchRecord(Book, 1, {
      with: {
        author: true,
        requiredAuthor: true,
        genres: { properties: { id: true } }
      }
    })
    expectTypeOf(author).toEqualTypeOf<Row | null>()
    expectTypeOf(requiredAuthor).toEqualTypeOf<Row>()
    expectTypeOf(genres).toEqualTypeOf<Row[]>()
    // Named shapes can filter the related records:
    const named = await fetchRecord(Book, 1, {
      with: { requiredAuthor: 'tiny' }
    })
    expectTypeOf(named.requiredAuthor).toEqualTypeOf<Row | null>()
    // Also when only one of the shapes that `with` can be does:
    const filtered = await fetchRecord(Book, 1, {
      with: { requiredAuthor: condition ? { where: { id: 1 } } : true }
    })
    expectTypeOf(filtered.requiredAuthor).toEqualTypeOf<Row | null>()
    expectTypeOf<Database>().toBeAny()
  })

  it('has the records of all shapes that `find` can be', async () => {
    const load = (find?: 'tiny') => fetchRecord(Book, 1, find)
    expectTypeOf(await load()).toEqualTypeOf<BookRecord | { id: number }>()
    const loadAll = (find?: 'tiny') => fetchRecords(Book, find)
    expectTypeOf(await loadAll()).toEqualTypeOf<
      (BookRecord | { id: number })[]
    >()
    const either = condition ? 'tiny' : { properties: { name: true as const } }
    expectTypeOf(await fetchRecord(Book, 1, either)).toEqualTypeOf<
      { id: number } | { name: string }
    >()
  })

  it('has untyped records where `find` is untyped', async () => {
    const find: any = 'tiny'
    expectTypeOf(await fetchRecord(Book, 1, find)).toEqualTypeOf<Row>()
    expectTypeOf(await fetchRecords(Book, find)).toEqualTypeOf<Row[]>()
  })

  it('refuses unknown names', async () => {
    // @ts-expect-error Unknown property.
    await fetchRecord(Book, 1, { properties: { nope: true } })
    // @ts-expect-error Unknown relation.
    await fetchRecord(Book, 1, { with: { nope: true } })
    // @ts-expect-error Unknown next to known property.
    await fetchRecord(Book, 1, { properties: { id: true, nope: true } })
    // @ts-expect-error Unknown next to known relation.
    await fetchRecords(Book, { with: { author: true, nope: true } })
    // @ts-expect-error Unknown shape.
    await fetchRecord(Book, 1, 'nope')
    // @ts-expect-error Names need to be known.
    await fetchRecords(Book, 'tiny' as string)
    // @ts-expect-error Properties are only `true`.
    await fetchRecord(Book, 1, { properties: { id: false } })
  })

  it('refuses unknown names in conditions and orders', async () => {
    // @ts-expect-error Unknown property.
    await fetchRecords(Book, { where: { id: 1, nope: 1 } })
    // @ts-expect-error Unknown property.
    await fetchRecords(Book, { orderBy: { id: 'asc', nope: 'asc' } })
    defineModel({
      schema,
      table: 'books',
      // @ts-expect-error Unknown property.
      shapes: { broken: { where: { nope: 1 } } }
    })
    const where: Where = { nope: 1 }
    await fetchRecords(Book, {
      where: { AND: [where, { NOT: { id: 1 } }], nameLength: { gt: 1 } },
      orderBy: { nameLength: 'desc last' }
    })
    await fetchRecords(Book, { where, properties: { id: true } })
    await fetchRecords(Book, {
      where: {
        ...(condition && { name: 'x' }),
        id: { in: [1, 2] },
        RAW: (table, { eq }) => eq(table.id, 1)
      }
    })
  })

  it('refuses unknown options', async () => {
    // @ts-expect-error Unknown option.
    await fetchRecord(Book, 1, { propertes: { id: true }, where: { id: 1 } })
    await fetchRecords(Book, {
      // @ts-expect-error Unknown option.
      with: { author: { propertes: { id: true }, where: { id: 1 } } }
    })
    // @ts-expect-error Unknown direction.
    await fetchRecords(Book, { orderBy: { id: 'ascending' } })
  })

  it('is named by `RecordOf`', () => {
    expectTypeOf<RecordOf<typeof Book>>().toEqualTypeOf<BookRecord>()
    expectTypeOf<RecordOf<typeof Book, 'tiny'>>().toEqualTypeOf<{
      id: number
    }>()
    expectTypeOf<
      RecordOf<typeof Book, { properties: { name: true } }>
    >().toEqualTypeOf<{ name: string }>()
    expectTypeOf<RecordOf<Model, 'any'>>().toEqualTypeOf<Row>()
    // @ts-expect-error Unknown shape.
    expectTypeOf<RecordOf<typeof Book, 'nope'>>()
  })
})

describe('Untyped relations of Drizzle models', () => {
  const Untyped = defineModel({
    schema,
    table: 'books',
    relations: (r: any) => ({
      author: r.one.authors({ from: r.books.authorId, to: r.authors.id })
    }),
    shapes: { full: { properties: { id: true }, with: { author: true } } }
  })

  it('load untyped records', async () => {
    const book = await fetchRecord(Untyped, 1, 'full')
    expectTypeOf(book.id).toEqualTypeOf<number>()
    expectTypeOf(book.author).toBeAny()
  })

  it('take untyped data', async () => {
    await patchRecord(Untyped, 1, { author: { anything: 1 } })
    await patchRecord(Untyped, 1, { author: [{ anything: 1 }] })
    // @ts-expect-error Unknown name.
    await patchRecord(Untyped, 1, { nope: 1 })
  })
})

describe('Saves of Drizzle records', () => {
  const Sale = defineModel({ schema, table: 'sales' })
  const Country = defineModel({ schema, table: 'countries' })

  it('return the id', async () => {
    const id = await insertRecord(Sale, { kind: 'shop' })
    expectTypeOf(id).toEqualTypeOf<number>()
    expectTypeOf(await patchRecord(Sale, id, {})).toEqualTypeOf<number>()
    // Drizzle's types don't tell other primary keys:
    expectTypeOf(await insertRecord(Country, { code: 'CH' })).toBeAny()
    // Changes return the id as given:
    expectTypeOf(await patchRecord(Sale, '1', {})).toEqualTypeOf<string>()
  })

  it('take columns and relations', async () => {
    await insertRecord(Sale, { id: 1, soldAt: new Date(), amount: null })
    await patchRecord(Sale, 1, { soldAt: '2026-01-01T00:00:00Z' })
    await patchRecord(Book, 1, { name: undefined, password: 'open sesame' })
    await insertRecord(Book, {
      '#id': 'book',
      'author': { '#ref': 'author' },
      'requiredAuthor': null,
      'genres': [{ id: 1, isMain: true }]
    })
  })

  it('take what was loaded or validated', async () => {
    const { id, ...data } = await fetchRecord(Book, 1)
    await insertRecord(Book, data)
    await patchRecord(Book, id, await fetchRecord(Book, id, 'withGenres'))
    const validated = await validateRecord(Book, data as unknown as Row)
    expectTypeOf(validated).toEqualTypeOf<RecordData<typeof Book>>()
    expectTypeOf(validated.name).toEqualTypeOf<string | undefined>()
    await insertRecord(Book, validated)
  })

  it('refuse unknown names', async () => {
    // @ts-expect-error Unknown column.
    await insertRecord(Sale, { kind: 'shop', nope: 1 })
    // @ts-expect-error Unknown column.
    await patchRecord(Sale, 1, { nope: 1 })
    // @ts-expect-error Computed.
    await patchRecord(Book, 1, { label: 'x' })
  })

  it('refuse wrong values', async () => {
    // @ts-expect-error Unknown value.
    await patchRecord(Sale, 1, { kind: 'online' })
    // @ts-expect-error Not a number.
    await patchRecord(Sale, 1, { amount: '1' })
    // @ts-expect-error Not a date.
    await patchRecord(Sale, 1, { soldAt: 1 })
    // @ts-expect-error Required.
    await patchRecord(Sale, 1, { soldAt: null })
    // @ts-expect-error Not a list.
    await patchRecord(Book, 1, { genres: { id: 1 } })
  })

  it('stay untyped without a typed model', async () => {
    expectTypeOf(await insertRecord(anyModel, { name: 1 })).toBeAny()
    const unknownModel: any = anyModel
    await insertRecord(unknownModel, { name: 1 })
    const data: Row = {}
    await patchRecord(Book, 1, data)
    expectTypeOf(await validateRecord(anyModel, data)).toEqualTypeOf<Row>()
  })
})

describe('Hooks of Drizzle models', () => {
  const Country = defineModel({ schema, table: 'countries' })
  type SaleRow = typeof sales.$inferSelect

  it('have the types of the table', () => {
    const Sale = defineModel({
      schema,
      table: 'sales',
      shapes: { tiny: { properties: { id: true } } },
      validate({ data }) {
        expectTypeOf(data.amount).toEqualTypeOf<number | null | undefined>()
        expectTypeOf(data.soldAt).toEqualTypeOf<Date | string | undefined>()
      },
      hooks: {
        'before:insert'({ items: [item], stored, inputs }) {
          expectTypeOf(item.id).toEqualTypeOf<number | undefined>()
          expectTypeOf(item.kind).toEqualTypeOf<'shop' | 'fair' | undefined>()
          // Dates can still be strings, as in JSON:
          expectTypeOf(item.soldAt).toEqualTypeOf<Date | string | undefined>()
          expectTypeOf(stored).toEqualTypeOf<SaleRow[] | undefined>()
          expectTypeOf(inputs).toEqualTypeOf<Row[] | undefined>()
          item.soldAt = new Date()
          item.soldAt = '2026-01-01T00:00:00Z'
          // @ts-expect-error Not a date.
          item.soldAt = 1
          // @ts-expect-error Unknown column.
          item.nope = 1
        },
        async 'before:update'({ items: [item], tx }) {
          expectTypeOf(item.id).toEqualTypeOf<number>()
          expectTypeOf(item.amount).toEqualTypeOf<number | null | undefined>()
          // Hooks can load and save records of their own model:
          const options = { database: tx }
          const sale = await fetchRecord(Sale, item.id, 'tiny', options)
          expectTypeOf(sale).toEqualTypeOf<{ id: number }>()
          await patchRecord(Sale, sale.id, { amount: 1 }, options)
        },
        'after:insert'({ items: [item] }) {
          expectTypeOf(item).toEqualTypeOf<SaleRow>()
        },
        'after:update'({ items: [item], stored }) {
          expectTypeOf(item).toEqualTypeOf<SaleRow>()
          expectTypeOf(stored).toEqualTypeOf<SaleRow[] | undefined>()
        },
        'before:delete'({ items: [item] }) {
          expectTypeOf(item).toEqualTypeOf<SaleRow>()
        },
        'after:delete'({ items: [item] }) {
          expectTypeOf(item).toEqualTypeOf<SaleRow>()
        }
      }
    })
    expectTypeOf(Sale.shapes.tiny.properties.id).toEqualTypeOf<true>()
  })

  it('can return what they save', () => {
    defineModel({
      schema,
      table: 'books',
      hooks: { 'after:insert': () => insertRecord(Country, { code: 'CH' }) }
    })
  })

  it('only tell the id of updates if it can be the key', () => {
    defineModel({
      schema,
      table: 'countries',
      hooks: {
        'before:update'({ items: [item] }) {
          expectTypeOf(item.id).toEqualTypeOf<number | null | undefined>()
        }
      }
    })
  })

  it('can be shared by models', () => {
    const hooks: ModelHooks = {
      'before:insert'({ items: [item] }) {
        expectTypeOf(item).toEqualTypeOf<Partial<Row>>()
      }
    }
    const trim = ({ items }: { items: Record<string, any>[] }) => {
      for (const item of items) item.name = item.name?.trim()
    }
    defineModel({ schema, table: 'sales', hooks })
    defineModel({ schema, table: 'books', hooks: { 'before:insert': trim } })
    const model = defineModel({ schema, table: 'books' })
    expectTypeOf(model).toExtend<Model>()
  })
})
