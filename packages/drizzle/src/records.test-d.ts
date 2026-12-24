import { describe, expectTypeOf, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { boolean, integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import {
  defineModel,
  fetchRecord,
  fetchRecords,
  type Database,
  type Model,
  type ModelShapes,
  type RecordOf,
  type Shape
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
const schema = { books, authors, genres, bookGenres }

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
