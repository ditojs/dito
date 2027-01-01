import { assertType, describe, expectTypeOf, it } from 'vitest'
import type { MiddlewareHandler } from 'hono'
import { z } from 'zod'
import {
  createApi,
  defineAction,
  defineController,
  defineMixin,
  type ControllerDefinition,
  type DitoEnv,
  type Middleware,
  type MixinDefinition
} from '@ditojs/server'
import type { Application } from '@ditojs/app'
import { createUsers } from '@ditojs/auth'
import {
  defineListAction,
  defineModelController,
  fetchRecords,
  serializeResult,
  type DrizzleAdapter,
  type Find,
  type ListOptions,
  type Model,
  type ModelControllerDefinition,
  type ModelVariables,
  type RelationVariables
} from './index.ts'
import { drizzle } from 'drizzle-orm/pglite'
import {
  bigserial,
  pgTable,
  serial,
  text,
  timestamp,
  type PgColumn
} from 'drizzle-orm/pg-core'
import { drizzle as drizzleSQLite } from 'drizzle-orm/libsql'
import {
  integer,
  sqliteTable,
  type SQLiteColumn
} from 'drizzle-orm/sqlite-core'
import { defineModel } from './model.ts'
import type { Book } from './test/demo-schema.ts'
import type { Row } from './types.ts'

const testUsersTable = pgTable('test_users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull(),
  hash: text('hash'),
  roles: text('roles').array().notNull(),
  lastLogin: timestamp('last_login', { withTimezone: true })
})
const testSessionsTable = pgTable('test_sessions', {
  id: text('id').primaryKey()
})
const testCredentialsTable = pgTable('test_credentials', {
  id: serial('id').primaryKey()
})
const testSchema = {
  testUsersTable,
  testSessionsTable,
  testCredentialsTable
}
const AdminUser = defineModel({ schema: testSchema, table: 'testUsersTable' })
const Session = defineModel({ schema: testSchema, table: 'testSessionsTable' })
const Credential = defineModel({
  schema: testSchema,
  table: 'testCredentialsTable'
})

declare const app: Application
declare const adapter: DrizzleAdapter
declare const bookModel: typeof Book
declare const adminModel: typeof AdminUser
declare const sessionModel: typeof Session
declare const credentialModel: typeof Credential

describe('Drizzle controller variables', () => {
  it('types model and relation controller contexts and middleware', () => {
    defineModelController({
      model: bookModel,
      path: 'books',
      authorize: async ({ model, fetchRecord }) => {
        expectTypeOf(model).toEqualTypeOf<Model>()
        await fetchRecord('summary')
        await fetchRecord({ find: 'summary' })
        return true
      },
      middleware: async (c, next) => {
        expectTypeOf(c.var.model).toEqualTypeOf<Model>()
        c.set('model', bookModel)
        // @ts-expect-error Models only.
        c.set('model', 'book')
        // @ts-expect-error Unknown variable.
        c.set('unknown', 1)
        await next()
      },
      resolveId: ({ id, model }) => {
        expectTypeOf(id).toEqualTypeOf<string>()
        expectTypeOf(model).toEqualTypeOf<Model>()
        return id
      },
      actions: {
        'get': defineListAction(),
        'get :id': ({ id, fetchRecord }) => {
          expectTypeOf(id).toEqualTypeOf<number>()
          return fetchRecord()
        },
        'post': defineAction({
          query: z.object({ draft: z.boolean() }),
          data: z.object({ name: z.string() }),
          handler: ({ query, data, model }) => {
            expectTypeOf(query.draft).toEqualTypeOf<boolean>()
            expectTypeOf(data.name).toEqualTypeOf<string>()
            expectTypeOf(model).toEqualTypeOf<Model>()
          }
        })
      },
      relations: {
        editions: {
          middleware: async (c, next) => {
            expectTypeOf(c.var.parentId).toBeAny()
            expectTypeOf(c.var.model).toEqualTypeOf<Model>()
            await next()
          },
          actions: {
            get: ({ parentId, fetchRecords }) => {
              expectTypeOf(parentId).toBeAny()
              return fetchRecords()
            }
          }
        }
      }
    })
  })

  it('accepts plain mixins, middleware, and createUsers() without casts', () => {
    const honoMiddleware: MiddlewareHandler<DitoEnv> = async (_c, next) => {
      await next()
    }
    const plainMiddleware: Middleware = async (_c, next) => {
      await next()
    }
    const untypedMiddleware: MiddlewareHandler = async (_c, next) => {
      await next()
    }
    const users = createUsers(adminModel, {
      secrets: ['secret'],
      session: { model: sessionModel, expiresAfter: '1h' },
      credentials: { model: credentialModel },
      afterLogin: ({ user }) => {
        expectTypeOf(user.username).toEqualTypeOf<string>()
      }
    })

    const ctrl = defineModelController({
      model: adminModel,
      path: 'admins',
      middleware: [honoMiddleware, plainMiddleware, untypedMiddleware],
      mixins: [defineMixin({ authorize: true }), users.defineActions()],
      authorize: ['superuser', users.isSelf]
    })
    createApi({ controllers: [ctrl] })
  })

  it('keeps model and relation variables out of incompatible controllers', () => {
    const modelMixin: MixinDefinition<ModelVariables> = {
      authorize: ({ model }) => !!model
    }
    const relationMixin: MixinDefinition<RelationVariables> = {
      authorize: ({ model, parentId }) => !!model && parentId !== undefined
    }
    // @ts-expect-error Plain controllers have no model.
    assertType(defineController({ path: 'books', mixins: [modelMixin] }))
    // @ts-expect-error Plain controllers have no `fetchRecords()`.
    defineController({ path: 'books', actions: { get: defineListAction() } })

    defineModelController({
      model: bookModel,
      path: 'books',
      relations: { editions: { mixins: [relationMixin] } }
    })
    defineModelController({
      model: bookModel,
      path: 'books',
      // @ts-expect-error Only relations have `parentId`.
      mixins: [relationMixin]
    })
  })

  it('checks ControllerDefinition<ModelVariables> assignability to createApi', () => {
    const typedCtrl: ControllerDefinition<ModelVariables> = {
      path: 'typed',
      authorize: ({ model }) => !!model,
      resolveId: ({ id, model }) => (model ? id : id)
    }
    createApi({ adapter, controllers: [typedCtrl] })
    const plainCtrl: ControllerDefinition = {
      path: 'plain',
      resolveId: ({ user, id }) => (user ? id : null)
    }
    createApi({ adapter, controllers: [plainCtrl] })
    // Spread into a fresh object literal (forces structural check against
    // `ControllerDefinition<any>`):
    createApi({ adapter, controllers: [{ ...plainCtrl, path: 'plain-v2' }] })
  })

  it('types fetchRecords options and serializeResult export', () => {
    expectTypeOf(
      fetchRecords(bookModel, 'internal', { limit: 10, offset: 5 })
    ).toEqualTypeOf<
      Promise<{ id: number; name: string; internalNote: string | null }[]>
    >()
    // @ts-expect-error `range` is not accepted on `fetchRecords()`.
    fetchRecords(bookModel, 'internal', { range: [0, 9] })

    expectTypeOf(serializeResult(app, { count: 1 })).toEqualTypeOf<{
      count: number
    }>()
  })
})

describe('Drizzle models in queries', () => {
  it('takes the columns and tables of models in the queries of apps', () => {
    const database = drizzle.mock()
    database
      .select({ name: adminModel.getColumn('username') })
      .from(adminModel.table)
      .orderBy(adminModel.columns.username)
    database
      .delete(adminModel.table)
      .returning({ id: adminModel.getColumn('id') })
    expectTypeOf(adminModel.getColumn('id')).toEqualTypeOf<PgColumn>()
  })

  it('takes the columns and tables of SQLite', () => {
    const notes = sqliteTable('notes', { id: integer().primaryKey() })
    const model = defineModel({ schema: { notes }, table: 'notes' })
    const database = drizzleSQLite.mock()
    database
      .select({ id: model.getColumn('id') })
      .from(model.table)
      .orderBy(model.columns.id)
    database.delete(model.table).returning({ id: model.getColumn('id') })
    expectTypeOf(model.getColumn('id')).toEqualTypeOf<SQLiteColumn>()
  })

  it('takes the join tables of relations', () => {
    const { table } = (adminModel as Model).relations.roles.through!
    drizzle.mock().delete(table)
  })

  it('takes the models of schemas without known tables', () => {
    const schema: Record<string, unknown> = {}
    const model = defineModel({ schema, table: 'users' })
    drizzle
      .mock()
      .select({ id: model.getColumn('id') })
      .from(model.table)
  })
})

describe('Handlers of Drizzle model controllers', () => {
  const schema = {
    books: pgTable('books', {
      id: serial().primaryKey(),
      name: text().notNull(),
      authorId: serial()
    }),
    authors: pgTable('authors', { id: serial().primaryKey() }),
    logs: pgTable('logs', { id: bigserial({ mode: 'bigint' }).primaryKey() })
  }
  const Novel = defineModel({
    schema,
    table: 'books',
    relations: r => ({
      author: r.one.authors({ from: r.books.authorId, to: r.authors.id }),
      others: r.many.books({ from: r.books.authorId, to: r.books.authorId })
    }),
    shapes: {
      tiny: { properties: { id: true } },
      queried: { query: async () => [] }
    }
  })
  const base = { model: Novel, path: 'novels' }
  type Novel = { id: number; name: string; authorId: number }
  type Tiny = { id: number }
  // Lists of requests with `range` also have the total:
  type List<T> = T[] | { results: T[]; total: number }

  it('have the types of the model and `find`', () => {
    defineModelController({
      ...base,
      find: 'tiny',
      authorize: async ({ fetchRecord }) => !!(await fetchRecord()).anything,
      actions: {
        'get': defineListAction({ find: 'tiny', maxRows: 10 }),
        'get all': async ({ fetchRecords }) => {
          expectTypeOf(await fetchRecords()).toEqualTypeOf<List<Tiny>>()
          expectTypeOf(
            await fetchRecords({ find: {}, maxRows: 10 })
          ).toEqualTypeOf<List<Novel>>()
          expectTypeOf(await fetchRecords({})).toEqualTypeOf<List<Novel>>()
          expectTypeOf(await fetchRecords({ maxRows: 10 })).toEqualTypeOf<
            List<Tiny>
          >()
        },
        'get :id': async ({ id, model, fetchRecord }) => {
          expectTypeOf(id).toEqualTypeOf<number>()
          expectTypeOf(model).toEqualTypeOf<typeof Novel>()
          expectTypeOf(await fetchRecord()).toEqualTypeOf<Tiny>()
          expectTypeOf(await fetchRecord({})).toEqualTypeOf<Novel>()
          expectTypeOf(
            await fetchRecord({ find: 'tiny' })
          ).toEqualTypeOf<Tiny>()
          expectTypeOf(await fetchRecord(() => 'tiny')).toBeAny()
          // @ts-expect-error Unknown shape.
          await fetchRecord('nope')
          // @ts-expect-error Unknown property.
          await fetchRecord({ properties: { id: true, nope: true } })
          // @ts-expect-error Unknown shape.
          await fetchRecord({ find: 'nope' })
        },
        // Calls within the definition don't know the model:
        'post :id/publish': defineAction({
          handler: async ({ id, model, fetchRecord }) => {
            expectTypeOf(id).toBeAny()
            expectTypeOf(model).toEqualTypeOf<Model>()
            expectTypeOf(await fetchRecord()).toBeAny()
          }
        })
      }
    })
  })

  it('have the types of all ways to write `find`', () => {
    defineModelController({
      ...base,
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toEqualTypeOf<Novel>()
        }
      }
    })
    defineModelController({
      ...base,
      find: { properties: { name: true } },
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toEqualTypeOf<{ name: string }>()
        }
      }
    })
    defineModelController({
      ...base,
      find: ({ params, user }) => ({
        properties: { id: true },
        where: { id: Number(params.id ?? user?.id) }
      }),
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toEqualTypeOf<Tiny>()
        }
      }
    })
    defineModelController({
      ...base,
      find: ({ user }) => (user ? 'tiny' : { properties: { name: true } }),
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toEqualTypeOf<
            Tiny | { name: string }
          >()
        }
      }
    })
    // Actions keep the `query` of the controller, which can load anything:
    defineModelController({
      ...base,
      find: { query: async () => [] },
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toBeAny()
          expectTypeOf(await fetchRecord('tiny')).toBeAny()
        }
      }
    })
    defineModelController({
      ...base,
      find: ({ user }) => (user ? 'queried' : 'tiny'),
      actions: {
        'get :id': async ({ fetchRecord }) => {
          expectTypeOf(await fetchRecord()).toBeAny()
          expectTypeOf(await fetchRecord('tiny')).toBeAny()
        }
      }
    })
  })

  it('get large ids as strings', () => {
    defineModelController({
      model: defineModel({ schema, table: 'logs' }),
      path: 'logs',
      actions: {
        'get :id': ({ id }) => {
          expectTypeOf(id).toEqualTypeOf<string>()
        }
      }
    })
  })

  it('are untyped where the definition is', () => {
    const definition: ModelControllerDefinition = {
      ...base,
      actions: {
        'get :id': async ({ id, fetchRecord }) => {
          expectTypeOf(id).toBeAny()
          expectTypeOf(await fetchRecord()).toBeAny()
        }
      }
    }
    defineModelController(definition)
    defineModelController({ ...definition, maxRows: 10 })
  })

  it('pass on options whose type is wide', () => {
    const load = (
      { fetchRecord, fetchRecords }: ModelVariables,
      options: ListOptions,
      find: Find
    ) => [fetchRecords(options), fetchRecord(find), fetchRecord({ find })]
    expectTypeOf(load).returns.toEqualTypeOf<Promise<any>[]>()
  })

  it('of relations have the parent, but untyped records', () => {
    defineModelController({
      ...base,
      relations: {
        others: {
          actions: {
            'get :id': async ({ parentId, fetchRecord }) => {
              expectTypeOf(parentId).toBeAny()
              expectTypeOf(await fetchRecord()).toBeAny()
            }
          }
        }
      }
    })
  })

  it('override the extensions of uploads', () => {
    defineModelController({
      ...base,
      uploads: { cover: { extensions: ['jpg'] }, scan: { extensions: 'pdf' } }
    })
    defineModelController({
      ...base,
      // @ts-expect-error Patterns only work in the admin.
      uploads: { cover: { extensions: /\.jpg$/ } }
    })
  })

  it('refuse unknown names', () => {
    // @ts-expect-error Unknown shape.
    defineModelController({ ...base, find: 'nope' })
    // @ts-expect-error Unknown property.
    defineModelController({ ...base, find: { properties: { nope: true } } })
    // @ts-expect-error Unknown relation.
    defineModelController({ ...base, relations: { nope: {} } })
    // @ts-expect-error Only relations to many have controllers.
    defineModelController({ ...base, relations: { author: {} } })
    // @ts-expect-error Unknown option.
    defineModelController({ ...base, grph: true })
  })
})
