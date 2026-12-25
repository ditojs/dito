// Type tests: nothing here runs, `tsc` checks that the lines with
// `@ts-expect-error` fail, and all others compile.
import type { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { createUsers } from '@ditojs/auth'
import { createDrizzleAdapter } from '../adapter.ts'
import { defineModelController } from '../controller.ts'
import { defineModel } from '../model.ts'
import {
  Address,
  Customer,
  Genre,
  Imprint,
  Book,
  books,
  Edition,
  schema,
  OrderItem,
  Order
} from './demo-schema.ts'

defineModel({
  schema,
  // @ts-expect-error: `table` only takes the keys of tables in the schema.
  table: 'nope'
})

// @ts-expect-error: models need the `schema` that their table is in.
defineModel({ table: 'books' })

defineModel({
  schema,
  table: 'books',
  relations: r => ({
    editions: r.many.editions({
      from: r.books.id,
      to: r.editions.bookId
    })
  }),
  // @ts-expect-error: `ownedRelations` only takes the names of relations.
  ownedRelations: ['nope']
})

defineModel({
  schema,
  table: 'imprints',
  // @ts-expect-error: `r` only knows the tables of the schema.
  relations: r => ({ nope: r.many.nope() })
})

defineModel({
  schema,
  table: 'books',
  // @ts-expect-error: `hidden` is a property keyword, not a model option.
  hidden: ['internalNote']
})

defineModel({
  schema,
  table: 'books',
  // @ts-expect-error: `dates` is replaced by `type: 'date'` on properties.
  dates: ['createdAt']
})

defineModel({
  schema,
  table: 'books',
  // @ts-expect-error: `version` is a property keyword, not a model option.
  version: 'updatedAt'
})

defineModel({
  schema,
  table: 'books',
  shapes: {
    // @ts-expect-error: `properties` only takes columns and properties.
    typo: { properties: { nope: true } }
  }
})

defineModel({
  schema,
  table: 'books',
  relations: r => ({
    imprint: r.one.imprints({
      from: r.books.imprintId,
      to: r.imprints.id
    })
  }),
  shapes: {
    // @ts-expect-error: `with` only takes the names of relations.
    typo: { with: { nope: true } }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    internalNote: { hidden: true },
    createdAt: { type: 'date' },
    updatedAt: { version: true },
    count: { sql: t => sql<number>`count(${t.id})`, hidden: true },
    label: { depends: ['name'], get: row => `${row.name}`, hidden: true }
  },
  shapes: { fine: { properties: { name: true, count: true, label: true } } }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: computed properties cannot be the version.
    count: { sql: t => sql<number>`count(${t.id})`, version: true }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: `t` is the table, which has no such column.
    typo: { sql: t => sql<number>`count(${t.nope})` }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: `sql` and `get` can't be mixed.
    mixed: { sql: () => sql<number>`1`, get: () => 1 }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: a computed property needs `sql` or `get`.
    plain: { depends: ['name'] }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    name: { minLength: 1, validate: ({ data }) => data.trim() === data },
    revision: { tuple: [{ type: 'integer' }, { type: 'integer' }] },
    documents: { items: { type: 'asset' } },
    order: { minimum: 0, nullable: true },
    createdAt: { required: false },
    count: { sql: t => sql<number>`count(${t.id})` }
  },
  shapes: { fine: { properties: { name: true, count: true } } }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: rules only take the keywords of their column's type.
    name: { minimum: 1 }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: tuples take a rule for each of their items.
    revision: { tuple: [{ type: 'integer' }] }
  }
})

defineModel({
  schema,
  table: 'printRuns',
  properties: { formats: { tuple: [{ minLength: 1 }, { type: 'text' }] } }
})

defineModel({
  schema,
  table: 'printRuns',
  properties: {
    // @ts-expect-error: the items of tuples take the keywords of their type.
    formats: { tuple: [{ minimum: 1 }] }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: columns take rules, no `sql` or `get`.
    name: { sql: () => sql<string>`'x'` }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    // @ts-expect-error: properties that are no column need `sql` or `get`.
    nope: { minLength: 1 }
  }
})

defineModel({
  schema,
  table: 'books',
  properties: {
    isbn: {
      validate: async ({ data, database }) => {
        const taken = await database.select().from(books)
        return !taken.some((book: { isbn: string }) => book.isbn === data)
      }
    }
  },
  validate: async ({ data, database, app, adapter, options }) => {
    const stored = await database.select().from(books)
    return [data, app, adapter, options].length > stored.length
  }
})

defineModel({
  schema,
  table: 'books',
  // @ts-expect-error: `validate` takes the data and its context.
  validate: ({ nope }) => nope
})

export async function checkAdapterDatabase(client: PGlite) {
  const adapter = createDrizzleAdapter({
    models: {
      Book,
      Edition,
      Imprint,
      Genre,
      Order,
      OrderItem,
      Address,
      Customer
    },
    database: relations => drizzle({ client, relations })
  })

  const book = await adapter.db.query.books.findFirst({
    with: { imprint: true, editions: true, genres: true }
  })
  const imprintName: string | undefined = book?.imprint?.name
  const editionName: string | undefined = book?.editions[0]?.name
  const genreName: string | undefined = book?.genres[0]?.name

  const order = await adapter.db.query.orders.findFirst({
    with: { previousOrder: true, followUps: true }
  })
  const previousNumber: string | undefined = order?.previousOrder?.orderNumber

  // @ts-expect-error: relations that no model declares are refused.
  await adapter.db.query.books.findMany({ with: { nope: true } })
  // @ts-expect-error: the fields of related records keep their types.
  const wrong: number = book?.imprint?.name

  defineModelController({
    model: Book,
    path: 'books',
    // @ts-expect-error: `defineModelController` reads `model.adapter`.
    adapter
  })

  return [
    imprintName,
    editionName,
    genreName,
    previousNumber,
    wrong
  ]
}

// `createUsers()` takes Drizzle models, and their users are their rows:
export function checkUsers(client: PGlite) {
  createDrizzleAdapter({
    models: { Customer },
    database: relations => drizzle({ client, relations })
  })
  return createUsers(Customer, {
    secrets: ['secret'],
    session: { model: Customer, expiresAfter: '1h' },
    properties: { username: 'email' },
    afterLogin: ({ user }) => {
      const email: string = user.email
      // @ts-expect-error: the users have no columns that their table hasn't.
      return [email, user.nope]
    }
  })
}
