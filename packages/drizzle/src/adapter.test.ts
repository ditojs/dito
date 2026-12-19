import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { Application, ResponseError } from '@ditojs/app'
import { createApi, createHono, type Handler } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { Address, Customer, ddl, Genre } from './test/demo-schema.ts'

describe('Drizzle adapter errors', () => {
  let client: PGlite
  let adapter: DrizzleAdapter
  const errors: unknown[] = []

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(ddl)
    const app = new Application({ config: { log: false } })
    await app.setup()
    adapter = createDrizzleAdapter(app, {
      models: { Genre, Customer, Address },
      createDatabase: relations => drizzle({ client, relations })
    })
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
        adapter,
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
      'select count(*)::int as count from customers'
    )
    return rows[0].count
  }

  beforeEach(() => {
    errors.length = 0
  })

  it('answers violations of unique constraints with 409', async () => {
    const { status, body } = await post(async ({ database }) => {
      const insert = () =>
        database.execute(
          sql`insert into customers (email) values ('ada@example.com')`
        )
      await insert()
      await insert()
    })
    expect(status).toBe(409)
    expect(body.type).toBe('UniqueViolationError')
    // As Objection, without the stored values of the conflict:
    expect(body.message).toBe(
      'duplicate key value violates unique constraint "customers_email_key"'
    )
    expect(JSON.stringify(body)).not.toContain('ada@example.com')
    expect(await getCount()).toBe(0)
  })

  it('answers violations of foreign keys with 409', async () => {
    const { status, body } = await post(({ database }) =>
      database.execute(
        sql`insert into order_items (order_id, name, price)
          values (-1, 'Emma', 10)`
      )
    )
    expect(status).toBe(409)
    expect(body.type).toBe('ForeignKeyViolationError')
    expect(body.message).toBe(
      'insert or update on table "order_items" violates foreign key ' +
      'constraint "order_items_order_id_fkey"'
    )
  })

  it('answers violations of checks with 400', async () => {
    const { status, body } = await post(async ({ database }) => {
      await database.execute(
        sql`create temporary table ratings (stars int check (stars > 0))`
      )
      await database.execute(sql`insert into ratings values (0)`)
    })
    expect(status).toBe(400)
    expect(body.type).toBe('CheckViolationError')
  })

  it('answers values that columns need with 400', async () => {
    const { status, body } = await post(({ database }) =>
      database.execute(sql`insert into customers (email) values (null)`)
    )
    expect(status).toBe(400)
    expect(body.type).toBe('NotNullViolationError')
  })

  it('answers values of the wrong type with 400', async () => {
    const { status, body } = await post(({ database }) =>
      database.execute(sql`select 'many'::int`)
    )
    expect(status).toBe(400)
    expect(body).toMatchObject({
      type: 'DataError',
      message: 'invalid input syntax for type integer: "many"'
    })
  })

  it('keeps the messages of internal database errors from clients', async () => {
    const { status, body } = await post(({ database }) =>
      database.execute(sql`select * from missing`)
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
})
