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
  serializeRow,
  type DrizzleAdapter,
  type FetchRecordsOptions,
  type Model,
  type ModelVariables,
  type RelationVariables,
  type Row
} from './index.ts'
import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'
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
declare const opts: FetchRecordsOptions
declare const bookModel: typeof Book
declare const adminModel: typeof AdminUser
declare const sessionModel: typeof Session
declare const credentialModel: typeof Credential

describe('Drizzle controller variables', () => {
  it('types model and relation controller contexts and middleware', () => {
    defineModelController({
      model: bookModel,
      path: 'books',
      authorize: ({ model }) => {
        expectTypeOf(model).toEqualTypeOf<Model>()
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
      adapter,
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
    createApi({ adapter, controllers: [ctrl] })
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

  it('types fetchRecords overloads and serializer exports', () => {
    expectTypeOf(fetchRecords(bookModel)).toEqualTypeOf<Promise<Row[]>>()
    expectTypeOf(
      fetchRecords(bookModel, 'summary', { limit: 10, offset: 5 })
    ).toEqualTypeOf<Promise<Row[]>>()
    expectTypeOf(
      fetchRecords(bookModel, 'summary', { range: [0, 9] })
    ).toEqualTypeOf<Promise<{ results: Row[]; total: number }>>()
    expectTypeOf(fetchRecords(bookModel, 'summary', opts)).toEqualTypeOf<
      Promise<Row[] | { results: Row[]; total: number }>
    >()
    // @ts-expect-error Cannot combine `range` with `limit`.
    fetchRecords(bookModel, 'summary', { range: [0, 9], limit: 5 })
    // @ts-expect-error Cannot combine `range` with `offset`.
    fetchRecords(bookModel, 'summary', { range: [0, 9], offset: 5 })

    expectTypeOf(serializeResult(app, { count: 1 })).toEqualTypeOf<{
      count: number
    }>()
    expectTypeOf(serializeRow(app, bookModel, { id: 1 })).toEqualTypeOf<Row>()
  })
})
