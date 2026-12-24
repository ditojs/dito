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
  type Model,
  type ModelVariables,
  type RelationVariables
} from './index.ts'
import type { Row } from './types.ts'
import { drizzle } from 'drizzle-orm/pglite'
import {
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
          expectTypeOf(id).toBeAny()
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
    expectTypeOf(fetchRecords(bookModel)).toEqualTypeOf<Promise<Row[]>>()
    expectTypeOf(
      fetchRecords(bookModel, 'summary', { limit: 10, offset: 5 })
    ).toEqualTypeOf<Promise<Row[]>>()
    // @ts-expect-error `range` is not accepted on `fetchRecords()`.
    fetchRecords(bookModel, 'summary', { range: [0, 9] })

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
