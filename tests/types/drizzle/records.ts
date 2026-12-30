import { expectTypeOf } from 'vitest'
import { z } from 'zod'
import { defineAction, type Middleware } from '@ditojs/server'
import {
  defineModelController,
  fetchRecord,
  insertRecord,
  patchRecord,
  type Database,
  type RecordData,
  type RecordOf,
  type Shape,
  type ShapeNameOf
} from '@ditojs/drizzle'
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

// Names in the shapes of relations are checked by the related models, but not
// the properties of to-many ones, as they can be columns of a join table:
await fetchRecord(Edition, 1, { with: { book: { with: { genres: true } } } })
const bookShape: Shape = { properties: { id: true, isMain: true } }
await fetchRecord(Edition, 1, { with: { book: bookShape } })
// @ts-expect-error Unknown shape.
await fetchRecord(Edition, 1, { with: { book: 'nope' } })
// @ts-expect-error Unknown shape.
await fetchRecord(Book, 1, { with: { editions: 'nope' } })
await fetchRecord(Edition, 1, {
  // @ts-expect-error Unknown property.
  with: { book: { properties: { nope: true } } }
})
await fetchRecord(Book, 1, {
  // @ts-expect-error Unknown relation.
  with: { editions: { with: { nope: true } } }
})
await fetchRecord(Book, 1, {
  // @ts-expect-error Unknown shape, two relations down.
  with: { editions: { with: { book: 'nope' } } }
})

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

// Saves take the data of related records, checked by their own models:
await insertRecord(Book, {
  name: 'Dune',
  editions: [{ isSold: true }, { id: 1 }],
  genres: [{ id: 1, isMain: true }]
})
await patchRecord(Edition, 1, { book: { id: 1, name: 'Dune' } })
await patchRecord(Edition, 1, { book: null })
await patchRecord(Book, 1, await fetchRecord(Book, 1, 'back'))
// @ts-expect-error Unknown column of a related record.
await patchRecord(Edition, 1, { book: { nope: 1 } })
// @ts-expect-error Not a list.
await patchRecord(Edition, 1, { book: [{ id: 1 }] })
await patchRecord(Book, 1, {
  // @ts-expect-error Wrong value in a list.
  editions: [{ isSold: 'yes' }]
})
// Helpers keep the types of saves, also of the relations they add:
await patchRecord(Article, 1, { previous: { id: 1 }, title: 'New' })
// @ts-expect-error Computed.
await patchRecord(Article, 1, { slug: 'new' })
expectTypeOf<RecordData<typeof Book>['name']>().toEqualTypeOf<
  string | undefined
>()

// The settings of actions written as objects have the types of the model, as
// their handlers do, also next to middleware that knows no variables:
declare const cache: Middleware

defineModelController({
  model: Book,
  path: 'books',
  find: 'back',
  actions: {
    'get :id': ({ database }) => {
      expectTypeOf(database).toEqualTypeOf<Database>()
    },
    'post :id/publish': {
      authorize: ({ id, model }) => {
        expectTypeOf(id).toEqualTypeOf<number>()
        expectTypeOf(model).toEqualTypeOf<typeof Book>()
        return true
      },
      middleware: async (c, next) => {
        expectTypeOf(c.var.id).toEqualTypeOf<number>()
        await next()
      },
      handler: async ({ id, model, database, fetchRecord }) => {
        expectTypeOf(id).toEqualTypeOf<number>()
        expectTypeOf(model).toEqualTypeOf<typeof Book>()
        expectTypeOf(database).toEqualTypeOf<Database>()
        expectTypeOf(await fetchRecord()).toEqualTypeOf<BookRecord>()
      }
    },
    'get cached': {
      middleware: cache,
      handler: ({ id }) => {
        expectTypeOf(id).toEqualTypeOf<number>()
      }
    },
    'get :id/cached': defineAction({
      middleware: [cache],
      handler: ({ id, database, fetchRecord }) => {
        expectTypeOf(id).toBeAny()
        expectTypeOf(database).toEqualTypeOf<Database>()
        return fetchRecord()
      }
    })
  },
  relations: {
    editions: {
      actions: {
        'get :id': {
          handler: ({ id, model }) => {
            expectTypeOf(id).toEqualTypeOf<number>()
            expectTypeOf(model).toEqualTypeOf<typeof Edition>()
          }
        },
        'get :id/cached': defineAction({
          middleware: cache,
          handler: ({ parentId, fetchRecord }) => {
            expectTypeOf(parentId).toBeAny()
            return fetchRecord()
          }
        })
      }
    }
  }
})

// `next()` returns what the default actions do:
defineModelController({
  model: Book,
  path: 'books',
  find: 'back',
  actions: {
    'get': async ({ next }) => {
      expectTypeOf(await next()).toEqualTypeOf<
        BookRecord[] | { results: BookRecord[]; total: number }
      >()
    },
    async 'get :id'({ next }) {
      expectTypeOf(await next()).toEqualTypeOf<BookRecord>()
    },
    'patch :id': {
      handler: async ({ next }) => {
        expectTypeOf(await next()).toEqualTypeOf<BookRecord>()
      }
    },
    'post': async ({ next }) => {
      expectTypeOf(await next()).toEqualTypeOf<BookRecord>()
    },
    'delete :id': async ({ next }) => {
      expectTypeOf(await next()).toEqualTypeOf<{ count: number }>()
    },
    'get :id/cover': async ({ next }) => {
      expectTypeOf(await next()).toBeUnknown()
    },
    // @ts-expect-error Unknown member.
    'get :id/title': ({ nope }) => nope
  },
  relations: {
    editions: {
      actions: {
        'get :id': async ({ next }) => {
          expectTypeOf(await next()).toBeUnknown()
        }
      }
    }
  }
})
defineModelController({
  model: Book,
  path: 'books',
  find: 'back',
  actions: {
    // The model isn't known yet within `defineAction()`:
    'post': defineAction({
      data: z.object({ name: z.string() }),
      handler: async ({ data, next }) => {
        expectTypeOf(data.name).toEqualTypeOf<string>()
        expectTypeOf(await next()).toBeUnknown()
      }
    }),
    'get :id/cover': defineAction({
      query: z.object({ width: z.number() }),
      handler: ({ query }) => {
        expectTypeOf(query.width).toEqualTypeOf<number>()
      }
    }),
    // @ts-expect-error Unknown member.
    'get :id': ({ nope }) => nope
  }
})
defineModelController({
  model: Book,
  path: 'books',
  find: { query: async () => [] },
  actions: {
    'get :id': async ({ next }) => {
      expectTypeOf(await next()).toBeAny()
    }
  }
})

// The controllers of relations have the related model:
defineModelController({
  model: Book,
  path: 'books',
  find: 'back',
  actions: {
    'get :id': async ({ fetchRecord }) => {
      expectTypeOf(await fetchRecord()).toEqualTypeOf<BookRecord>()
    }
  },
  relations: {
    editions: {
      actions: {
        'get :id': ({ id, model }) => {
          expectTypeOf(id).toEqualTypeOf<number>()
          expectTypeOf(model).toEqualTypeOf<typeof Edition>()
        }
      }
    }
  }
})

// Their `find` takes the shapes and relations of that model, and columns of a
// join table:
defineModelController({
  model: Book,
  path: 'books',
  relations: { editions: { find: 'full' }, genres: { find: () => 'any' } }
})
defineModelController({
  model: Book,
  path: 'books',
  relations: {
    editions: { find: { with: { book: 'tiny' } } },
    genres: { find: { properties: { id: true, isMain: true } } }
  }
})
defineModelController({
  model: Book,
  path: 'books',
  // @ts-expect-error Unknown shape.
  relations: { editions: { find: 'nope' } }
})
defineModelController({
  model: Book,
  path: 'books',
  // @ts-expect-error Unknown relation.
  relations: { editions: { find: { with: { nope: true } } } }
})

// Only relations to many have controllers, also in models without any:
defineModelController({
  model: Edition,
  path: 'editions',
  // @ts-expect-error A relation to one.
  relations: { book: {} }
})
defineModelController({
  model: Edition,
  path: 'editions',
  // @ts-expect-error Unknown relation.
  relations: { nope: {} }
})

// The registered database, and its transactions:
expectTypeOf<Database>().not.toBeAny()

export async function countBooks(database: Database): Promise<number> {
  const rows = await database.select({ id: books.id }).from(books)
  expectTypeOf(rows).toEqualTypeOf<Tiny[]>()
  // @ts-expect-error Unknown method.
  database.nope()
  return database.transaction(transaction => countBooks(transaction))
}

// Apps can type functions that take the name of a shape:
declare function getBook<TShape extends ShapeNameOf<typeof Book>>(
  shape: TShape
): RecordOf<typeof Book, TShape>

expectTypeOf(getBook('tiny')).toEqualTypeOf<Tiny>()
// @ts-expect-error Unknown shape.
getBook('nope')
