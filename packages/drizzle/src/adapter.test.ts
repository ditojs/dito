import { sql } from 'drizzle-orm'
import { pgTable, serial, text } from './test/tables.ts'
import * as pg from 'drizzle-orm/pg-core'
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { Application, ResponseError } from '@ditojs/app'
import { createUsers } from '@ditojs/auth'
import { createApi, createHono, type Handler } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import { Address, Customer, ddl, Genre } from './test/demo-schema.ts'
import {
  createTestClient,
  drizzle,
  execute,
  integerType,
  isMySQLTest,
  isSQLiteTest,
  type TestClient
} from './test/database.ts'

describe('Drizzle adapter models', () => {
  const pgNotes = pg.pgTable('notes', { id: pg.serial().primaryKey() })
  const sqliteNotes = sqliteTable('notes', { id: integer().primaryKey() })
  const schema = { pgNotes, sqliteNotes }
  const PgNote = defineModel({ schema, table: 'pgNotes' })
  const SQLiteNote = defineModel({ schema, table: 'sqliteNotes' })
  const database = () => ({ transaction: () => {} })
  const message = 'Unable to use models of different databases in one adapter.'

  it('refuses models of different databases', () => {
    expect(() =>
      createDrizzleAdapter({
        models: { PgNote, SQLiteNote },
        database
      })
    ).toThrow(message)
    expect(() =>
      createDrizzleAdapter({
        models: { PgNote },
        database,
        assets: { model: SQLiteNote }
      })
    ).toThrow(message)
    const adapter = createDrizzleAdapter({
      models: { PgNote },
      database
    })
    expect(() => adapter.createSessionStore(SQLiteNote)).toThrow(message)
    expect(() => adapter.createCredentials(PgNote, SQLiteNote)).toThrow(message)
  })
})

describe('Drizzle adapter errors', () => {
  let client: TestClient
  let adapter: DrizzleAdapter<any>
  const errors: unknown[] = []

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Genre, Customer, Address },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  afterAll(async () => {
    await client.close()
  })

  // Runs the handler as a transacted action of the customers, and answers
  // with the status and body of its response:
  async function post(handler: Handler) {
    const hono = createHono()
    hono.route(
      '/api',
      createApi({
        onError: ({ error }) => {
          errors.push(error)
        },
        controllers: [
          defineModelController({
            model: Customer,
            path: 'customers',
            authorize: true,
            transacted: true,
            actions: { 'post': true, 'post import': handler }
          })
        ]
      })
    )
    const res = await hono.fetch(
      new Request('http://localhost/api/customers/import', { method: 'POST' })
    )
    return { status: res.status, body: await res.json() }
  }

  const getCount = async () => {
    const { rows } = await client.query<{ count: number }>(
      `select cast(count(*) as ${integerType}) as count from customers`
    )
    return rows[0].count
  }

  beforeEach(() => {
    errors.length = 0
  })

  it('answers violations of unique constraints with 409', async () => {
    const { status, body } = await post(async ({ database }) => {
      const insert = () =>
        execute(
          database,
          sql`insert into customers (email) values ('ada@example.com')`
        )
      await insert()
      await insert()
    })
    expect(status).toBe(409)
    expect(body.type).toBe('UniqueViolationError')
    // As Objection, without the stored values of the conflict:
    expect(body.message).toBe(
      isSQLiteTest
        ? 'SQLITE_CONSTRAINT: UNIQUE constraint failed: customers.email'
        : isMySQLTest
          ? `Duplicate entry for key 'customers.email'`
          : 'duplicate key value violates unique constraint "customers_email_key"'
    )
    expect(JSON.stringify(body)).not.toContain('ada@example.com')
    expect(await getCount()).toBe(0)
  })

  it('answers violations of foreign keys with 409', async () => {
    const { status, body } = await post(({ database }) =>
      execute(
        database,
        sql`insert into order_items (order_id, name, price)
          values (-1, 'Emma', 10)`
      )
    )
    expect(status).toBe(409)
    expect(body.type).toBe('ForeignKeyViolationError')
    expect(body.message).toBe(
      isSQLiteTest
        ? 'SQLITE_CONSTRAINT: FOREIGN KEY constraint failed'
        : isMySQLTest
          ? 'Cannot add or update a child row: a foreign key constraint fails ' +
            '(`order_items`, CONSTRAINT `order_items_ibfk_1` FOREIGN KEY ' +
            '(`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE)'
          : 'insert or update on table "order_items" violates foreign key ' +
            'constraint "order_items_order_id_fkey"'
    )
  })

  it('answers violations of checks with 400', async () => {
    const { status, body } = await post(async ({ database }) => {
      await execute(
        database,
        sql`create temporary table ratings (stars int check (stars > 0))`
      )
      await execute(database, sql`insert into ratings values (0)`)
    })
    expect(status).toBe(400)
    expect(body.type).toBe('CheckViolationError')
  })

  it('answers values that columns need with 400', async () => {
    const { status, body } = await post(({ database }) =>
      execute(database, sql`insert into customers (email) values (null)`)
    )
    expect(status).toBe(400)
    expect(body.type).toBe('NotNullViolationError')
  })

  // SQLite converts any text to a number:
  it.skipIf(isSQLiteTest)(
    'answers values of the wrong type with 400',
    async () => {
      const { status, body } = await post(({ database }) =>
        execute(
          database,
          isMySQLTest
            ? sql`insert into order_items (order_id, name, price)
                values (1, 'Emma', 'many')`
            : sql`select 'many'::int`
        )
      )
      expect(status).toBe(400)
      expect(body).toMatchObject({
        type: 'DataError',
        message: isMySQLTest
          ? 'Invalid value'
          : 'invalid input syntax for type integer: "many"'
      })
    }
  )

  it('keeps the messages of internal database errors from clients', async () => {
    const { status, body } = await post(({ database }) =>
      execute(database, sql`select * from missing`)
    )
    expect(status).toBe(500)
    expect(body).toStrictEqual({
      message: 'Internal Server Error',
      status: 500
    })
    expect(errors).toHaveLength(1)
  })

  it('answers response errors with their status, message and data', async () => {
    const { status, body } = await post(() => {
      throw new ResponseError({
        message: 'The customer is blocked.',
        status: 403,
        code: 'BLOCKED'
      })
    })
    expect(status).toBe(403)
    expect(body).toMatchObject({
      message: 'The customer is blocked.',
      code: 'BLOCKED'
    })
  })

  // As the server answers them, and with it Objection:
  it('keeps the data of response errors that it hides from clients', async () => {
    const { status, body } = await post(() => {
      throw new ResponseError({
        message: 'The mail server is down.',
        status: 503,
        host: 'mail.internal'
      })
    })
    expect(status).toBe(503)
    expect(body).toStrictEqual({
      message: 'Service Unavailable',
      status: 503
    })
  })

  it('leaves errors that the database did not raise to the server', () => {
    for (const error of [new Error('No code'), { code: 'toString' }, 'text']) {
      expect(adapter.toHttpError!({ error } as any)).toBeUndefined()
    }
  })
})

describe('Drizzle adapters on Application', () => {
  it('registers two Drizzle adapters under distinct keys on one Application', async () => {
    const mainClient = await createTestClient()
    const analyticsClient = await createTestClient()
    try {
      await mainClient.exec(
        'CREATE TABLE items (id SERIAL PRIMARY KEY, name TEXT NOT NULL)'
      )
      await analyticsClient.exec(
        'CREATE TABLE events (id SERIAL PRIMARY KEY, name TEXT NOT NULL)'
      )
      const items = pgTable('items', {
        id: serial('id').primaryKey(),
        name: text('name').notNull()
      })
      const events = pgTable('events', {
        id: serial('id').primaryKey(),
        name: text('name').notNull()
      })
      const Item = defineModel({ schema: { items }, table: 'items' })
      const Event = defineModel({ schema: { events }, table: 'events' })

      const main = createDrizzleAdapter({
        models: { Item },
        database: relations => drizzle({ client: mainClient, relations })
      })
      const analytics = createDrizzleAdapter({
        models: { Event },
        database: relations => drizzle({ client: analyticsClient, relations })
      })
      expect(() => main.app).toThrow(
        'Unable to use the adapter before it is passed to an Application.'
      )
      const app = new Application({
        config: { log: false },
        adapters: { main, analytics }
      })
      await app.setup()

      expect(() => new Application({ adapters: { other: main } })).toThrow(
        'Unable to attach an adapter to more than one Application.'
      )

      expect(app.adapters.main).toBe(main)
      expect(app.adapters.analytics).toBe(analytics)
      expect(main.app).toBe(app)
      expect(analytics.app).toBe(app)

      await main.db.insert(items).values({ name: 'Book' })
      await analytics.db.insert(events).values({ name: 'purchase' })

      const hono = createHono()
      hono.route(
        '/api/main',
        createApi({
          controllers: [
            defineModelController({
              model: Item,
              path: 'items',
              authorize: true,
              actions: { get: true }
            })
          ]
        })
      )
      hono.route(
        '/api/analytics',
        createApi({
          controllers: [
            defineModelController({
              model: Event,
              path: 'events',
              authorize: true,
              actions: { get: true }
            })
          ]
        })
      )

      const mainRes = await hono.fetch(
        new Request('http://localhost/api/main/items')
      )
      const analyticsRes = await hono.fetch(
        new Request('http://localhost/api/analytics/events')
      )
      expect(await mainRes.json()).toMatchObject([{ name: 'Book' }])
      expect(await analyticsRes.json()).toMatchObject([{ name: 'purchase' }])
    } finally {
      await mainClient.close()
      await analyticsClient.close()
    }
  })

  it('throws in createUsers() when a model has no adapter yet', () => {
    const accounts = pgTable('accounts', {
      id: serial('id').primaryKey(),
      username: text('username').notNull(),
      hash: text('hash'),
      roles: text('roles').array().notNull()
    })
    const UnregisteredUser = defineModel({
      schema: { accounts },
      table: 'accounts'
    })
    expect(() =>
      createUsers(UnregisteredUser, {
        secrets: ['test-secret-0123456789abcdef'],
        session: { expiresAfter: '1h' }
      })
    ).toThrow(
      `Unable to create users for 'model' before it is registered with an adapter.`
    )
  })
})
