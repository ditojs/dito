import { expectTypeOf } from 'vitest'
import { fetchRecord, type Database } from '@ditojs/drizzle'
import { getBookId, getTime, renameBook } from './functions.ts'
import { Article, Book, Edition } from './models.ts'
import { books } from './schema.ts'

type Tiny = { id: number }
type EditionRecord = {
  id: number
  bookId: number
  name: string
  isSold: boolean
}
type BookRecord = {
  id: number
  name: string
  isNew: boolean
  label: string
  editions: { id: number; isSold: boolean }[]
}

// Related records follow the shapes of their own models, in both directions:
const book = await fetchRecord(Book, 1, 'back')
expectTypeOf(book).toEqualTypeOf<BookRecord>()
expectTypeOf(book.editions[0].isSold).not.toBeAny()
expectTypeOf(await fetchRecord(Edition, 1, 'full')).toEqualTypeOf<{
  id: number
  book: BookRecord
}>()

// Relations in shapes written inline:
const { editions } = await fetchRecord(Book, 1, { with: { editions: true } })
expectTypeOf(editions).toEqualTypeOf<EditionRecord[]>()
const filtered = await fetchRecord(Edition, 1, {
  properties: { id: true },
  with: { book: { properties: { id: true }, where: { id: 1 } } }
})
expectTypeOf(filtered).toEqualTypeOf<{ id: number; book: Tiny | null }>()

// Columns of the join table aren't typed:
const { genres } = await fetchRecord(Book, 1, {
  with: { genres: { properties: { id: true, isMain: true } } }
})
expectTypeOf(genres).toEqualTypeOf<{ id: number; isMain: unknown }[]>()

// Other ways to write shapes:
const lazy = await fetchRecord(Book, 1, 'lazy')
expectTypeOf(lazy.editions).toEqualTypeOf<{ id: number; isSold: boolean }[]>()
const wide = await fetchRecord(Book, 1, 'wide')
expectTypeOf(wide.editions).toEqualTypeOf<Record<string, any>[]>()
const exact = await fetchRecord(Book, 1, {
  ...Book.shapes.exact,
  orderBy: { id: 'asc' }
})
expectTypeOf(exact.editions).toEqualTypeOf<Tiny[]>()

// Relations and properties that a helper adds:
const article = await fetchRecord(Article, 1, 'back')
expectTypeOf(article).toEqualTypeOf<{
  id: number
  isLatest: boolean
  slug: string
  previous: Tiny | null
  revisions: Tiny[]
  book: Tiny | null
}>()
expectTypeOf(article.slug).not.toBeAny()

// Functions take the records they name, and those with more:
renameBook(book)
getBookId(book)
getTime(await fetchRecord(Book, 1))
// @ts-expect-error The record lacks the relation.
renameBook(await fetchRecord(Book, 1, 'tiny'))

// The registered database, and its transactions:
expectTypeOf<Database>().not.toBeAny()

export async function countBooks(database: Database): Promise<number> {
  const rows = await database.select({ id: books.id }).from(books)
  expectTypeOf(rows).toEqualTypeOf<Tiny[]>()
  // @ts-expect-error Unknown method.
  database.nope()
  return database.transaction(transaction => countBooks(transaction))
}
