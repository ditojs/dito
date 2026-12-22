import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import {
  Address,
  addresses,
  Book,
  Customer,
  ddl,
  Edition,
  editions,
  Genre,
  Imprint,
  Order,
  OrderItem,
  orders,
  Printing,
  printings
} from './test/demo-schema.ts'
import type { AnyModel, Find } from './types.ts'

// The series of books, which name their first and their latest volume among
// the volumes that they own:
const seriesTable = pgTable('series', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  firstVolumeId: integer('first_volume_id'),
  latestVolumeId: integer('latest_volume_id')
})

const volumesTable = pgTable('volumes', {
  id: serial('id').primaryKey(),
  seriesId: integer('series_id')
    .notNull()
    .references(() => seriesTable.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  secret: text('secret')
})

const seriesSchema = { seriesTable, volumesTable }

const Series = defineModel({
  schema: seriesSchema,
  table: 'seriesTable',
  relations: r => ({
    firstVolume: r.one.volumesTable({
      from: r.seriesTable.firstVolumeId,
      to: r.volumesTable.id
    }),
    latestVolume: r.one.volumesTable({
      from: r.seriesTable.latestVolumeId,
      to: r.volumesTable.id
    }),
    volumes: r.many.volumesTable({
      from: r.seriesTable.id,
      to: r.volumesTable.seriesId
    })
  }),
  ownedRelations: ['volumes']
})

const Volume = defineModel({
  schema: seriesSchema,
  table: 'volumesTable',
  properties: {
    secret: { hidden: true }
  }
})

describe('Drizzle graph saves', () => {
  let client: PGlite
  let adapter: DrizzleAdapter
  let storageDir: string
  let hono: ReturnType<typeof createHono>

  const send = async (method: string, urlPath: string, body?: unknown) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method,
        headers:
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : undefined
    }
  }

  const book = { isbn: 'isbn-emma', name: 'Emma', revision: [1, 0] }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    client = await PGlite.create()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Book,
        Edition,
        Printing,
        Imprint,
        Genre,
        Order,
        OrderItem,
        Address,
        Customer
      },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: {
        log: false,
        app: { keys: ['test-signing-key'] },
        storages: {
          documents: {
            type: 'disk',
            path: storageDir,
            url: 'http://localhost/uploads'
          }
        }
      },
      adapters: { main: adapter }
    })
    await app.setup()
    const actions = {
      'post': true,
      'get :id': true,
      'patch :id': true,
      'delete :id': true
    } as const
    const define = (
      path: string,
      model: AnyModel,
      definition: { graph?: boolean; find?: Find } = {}
    ) =>
      defineModelController({
        path,
        model,
        authorize: true,
        graph: true,
        actions,
        ...definition
      })
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          define('books', Book, {
            find: { with: { editions: { with: { printings: true } } } }
          }),
          define('plain-books', Book, { graph: false }),
          define('orders', Order, {
            find: {
              with: {
                billingAddress: true,
                deliveryAddress: true,
                followUps: true
              }
            }
          }),
          define('customers', Customer, { find: { with: { address: true } } })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  it('answers 404 for saves and deletes of records that do not exist', async () => {
    const patch = { name: 'Persuasion' }
    expect((await send('PATCH', 'books/9999', patch)).status).toBe(404)
    expect((await send('PATCH', 'plain-books/9999', patch)).status).toBe(404)
    expect((await send('DELETE', 'books/9999')).status).toBe(404)
  })

  it('refuses bodies that are no objects', async () => {
    for (const body of [[book], 'Emma', null]) {
      const { status, body: error } = await send('POST', 'books', body)
      expect(status).toBe(400)
      expect(error.errors).toStrictEqual({
        '': [{ message: 'must be object', keyword: 'type' }]
      })
    }
  })

  it('refuses relations of graphs whose values have the wrong type', async () => {
    const getErrorKeys = async (urlPath: string, body: object) => {
      const { status, body: data } = await send('POST', urlPath, body)
      expect(status).toBe(400)
      return Object.keys(data.errors)
    }
    const getBookErrorKeys = (data: object) =>
      getErrorKeys('books', { ...book, ...data })
    expect(await getBookErrorKeys({ editions: 'Hardcover' })).toStrictEqual([
      'editions'
    ])
    expect(await getBookErrorKeys({ editions: ['Hardcover'] })).toStrictEqual([
      'editions/0'
    ])
    expect(await getBookErrorKeys({ genres: 'Crime' })).toStrictEqual([
      'genres'
    ])
    expect(await getBookErrorKeys({ genres: ['Crime'] })).toStrictEqual([
      'genres/0'
    ])
    // Links refer to records by their key, and create none:
    expect(
      await getBookErrorKeys({ genres: [{ name: 'Crime' }] })
    ).toStrictEqual(['genres/0'])
    expect(await getBookErrorKeys({ imprint: 'Penguin' })).toStrictEqual([
      'imprint'
    ])
    expect(await getBookErrorKeys({ imprint: {} })).toStrictEqual(['imprint'])
    expect(
      await getErrorKeys('customers', {
        email: 'reader@example.com',
        address: 'Zurich'
      })
    ).toStrictEqual(['address'])
  })

  it('refuses graph ids that appear twice', async () => {
    const { status, body } = await send('POST', 'books', {
      ...book,
      editions: [
        { '#id': 'first', 'name': 'Hardcover' },
        { '#id': 'first', 'name': 'Paperback' }
      ]
    })
    expect(status).toBe(400)
    expect(body.message).toBe(`Duplicate graph id: 'first'.`)
  })

  it('refuses links to unknown graph references', async () => {
    const { status, body } = await send('POST', 'books', {
      ...book,
      genres: [{ '#ref': 'crime' }]
    })
    expect(status).toBe(400)
    expect(body.message).toBe(`Unknown graph reference: 'crime'.`)
  })

  it('deletes all rows that a record owns', async () => {
    const { body: created } = await send('POST', 'books', {
      ...book,
      editions: [
        { name: 'Hardcover', printings: [{ name: 'First' }] },
        {
          name: 'Paperback',
          printings: [{ name: 'First' }, { name: 'Second' }]
        }
      ]
    })
    expect((await send('DELETE', `books/${created.id}`)).status).toBe(200)
    const editionIds = created.editions.map(({ id }: { id: number }) => id)
    for (const id of editionIds) {
      expect(
        await adapter.db.select().from(editions).where(eq(editions.id, id))
      ).toStrictEqual([])
      expect(
        await adapter.db
          .select()
          .from(printings)
          .where(eq(printings.editionId, id))
      ).toStrictEqual([])
    }
  })

  it('replaces and removes the owned records whose keys a record holds', async () => {
    const zurich = { city: 'Zurich', country: 'CH' }
    const { status, body: created } = await send('POST', 'orders', {
      orderNumber: 'ORD-ADDR',
      billingAddress: zurich,
      deliveryAddress: null
    })
    expect(status).toBe(201)
    expect(created.deliveryAddress).toBeNull()
    const storedId = created.billingAddress.id
    const { body: replaced } = await send('PATCH', `orders/${created.id}`, {
      billingAddress: { city: 'Basel', country: 'CH' }
    })
    expect(replaced.billingAddress).toMatchObject({ city: 'Basel' })
    expect(replaced.billingAddress.id).not.toBe(storedId)
    expect(
      await adapter.db
        .select()
        .from(addresses)
        .where(eq(addresses.id, storedId))
    ).toStrictEqual([])
  })

  it('replaces and removes the owned records that hold the key of a record', async () => {
    const { body: created } = await send('POST', 'customers', {
      email: 'editor@example.com',
      address: { city: 'Zurich', country: 'CH' }
    })
    const storedId = created.address.id
    const { body: replaced } = await send('PATCH', `customers/${created.id}`, {
      address: { city: 'Basel', country: 'CH' }
    })
    expect(replaced.address).toMatchObject({ city: 'Basel' })
    expect(replaced.address.id).not.toBe(storedId)
    const { body: removed } = await send('PATCH', `customers/${created.id}`, {
      address: null
    })
    expect(removed.address).toBeNull()
    expect(
      await adapter.db
        .select()
        .from(addresses)
        .where(eq(addresses.customerId, created.id))
    ).toStrictEqual([])
    // Without an address to remove:
    const { status, body: unchanged } = await send(
      'PATCH',
      `customers/${created.id}`,
      { address: null }
    )
    expect(status).toBe(200)
    expect(unchanged.address).toBeNull()
  })

  it('relates records by keys that change in the same save', async () => {
    const [first] = await adapter.db
      .insert(orders)
      .values({ orderNumber: 'ORD-10' })
      .returning()
    const [followUp] = await adapter.db
      .insert(orders)
      .values({ orderNumber: 'ORD-11' })
      .returning()
    const { status, body } = await send('PATCH', `orders/${first.id}`, {
      orderNumber: 'ORD-10B',
      followUps: [{ id: followUp.id }]
    })
    expect(status).toBe(200)
    expect(body.followUps).toMatchObject([
      { id: followUp.id, previousOrderNumber: 'ORD-10B' }
    ])
  })
})

describe('Drizzle graph saves of cycles', () => {
  let client: PGlite
  let hono: ReturnType<typeof createHono>

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`
      CREATE TABLE series (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        first_volume_id INTEGER,
        latest_volume_id INTEGER
      );
      CREATE TABLE volumes (
        id SERIAL PRIMARY KEY,
        series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        secret TEXT
      );
    `)
    const adapter = createDrizzleAdapter({
      models: { Series, Volume },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'series',
            model: Series,
            authorize: true,
            graph: true,
            find: { with: { volumes: true } },
            actions: { 'post': true, 'patch :id': true }
          })
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
  })

  const send = async (urlPath: string, body: unknown) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    )
    return { status: response.status, body: await response.json() }
  }

  it('defers several nullable references to break their cycles', async () => {
    const { status, body } = await send('series', {
      name: 'Dune Chronicles',
      firstVolume: { '#ref': 'dune' },
      latestVolume: { '#ref': 'chapterhouse' },
      volumes: [
        { '#id': 'dune', 'name': 'Dune' },
        { '#id': 'chapterhouse', 'name': 'Chapterhouse' }
      ]
    })
    expect(status).toBe(201)
    const [dune, chapterhouse] = body.volumes
    expect(body.firstVolumeId).toBe(dune.id)
    expect(body.latestVolumeId).toBe(chapterhouse.id)
  })

  it('does not let __proto__ keys inject unstripped nested relation data on graph PATCH', async () => {
    const { status, body } = await send('series', {
      name: 'Foundation',
      volumes: [{ name: 'Foundation' }]
    })
    expect(status).toBe(201)
    const [volume] = body.volumes

    const rawPatch = await hono.fetch(
      new Request(`http://localhost/api/series/${body.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: `{"__proto__":{"volumes":[{"id":${
          volume.id
        },"name":"Tampered","secret":"leaked"}]}}`
      })
    )
    expect(rawPatch.status).toBe(200)

    const { rows } = await client.query<{
      name: string
      secret: string | null
    }>(
      'SELECT name, secret FROM volumes WHERE id = $1',
      [volume.id]
    )
    expect(rows[0]).toEqual({ name: 'Foundation', secret: null })
  })
})

describe('single through relation saves', () => {
  const membersTable = pgTable('members', {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1)
  })

  const plansTable = pgTable('plans', {
    id: serial('id').primaryKey(),
    name: text('name').notNull()
  })

  const memberPlansTable = pgTable('member_plans', {
    memberId: integer('member_id')
      .notNull()
      .unique()
      .references(() => membersTable.id, { onDelete: 'cascade' }),
    planId: integer('plan_id')
      .notNull()
      .references(() => plansTable.id, { onDelete: 'cascade' })
  })

  const schema = { membersTable, plansTable, memberPlansTable }

  const Plan = defineModel({
    schema,
    table: 'plansTable',
    properties: {
      name: { type: 'string', required: true }
    }
  })

  const Member = defineModel({
    schema,
    table: 'membersTable',
    relations: r => ({
      plan: r.one.plansTable({
        from: r.membersTable.id.through(r.memberPlansTable.memberId),
        to: r.plansTable.id.through(r.memberPlansTable.planId)
      })
    }),
    properties: {
      name: { type: 'string', required: true },
      version: { type: 'integer', version: true }
    }
  })

  const queries: string[] = []
  let client: PGlite
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>

  const send = async (
    method: string,
    urlPath: string,
    body?: unknown,
    version?: string | null
  ) => {
    const response = await hono.fetch(
      new Request(`http://localhost/api/${urlPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(version ? { 'Dito-Record-Version': version } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      version: response.headers.get('Dito-Record-Version'),
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`
      CREATE TABLE members (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE plans (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE member_plans (
        member_id INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
        plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE
      );
    `)
    adapter = createDrizzleAdapter({
      models: { Member, Plan },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => queries.push(query) }
        })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'members',
            model: Member,
            authorize: true,
            graph: true,
            delta: true,
            find: { with: { plan: true } },
            actions: {
              'get :id': true,
              'post': true,
              'patch :id': true,
              'delete :id': true
            }
          }),
          defineModelController({
            path: 'plans',
            model: Plan,
            authorize: true,
            actions: { get: true, post: true }
          })
        ]
      })
    )
  })

  beforeEach(async () => {
    queries.length = 0
    await client.exec(
      'TRUNCATE member_plans, members, plans RESTART IDENTITY CASCADE'
    )
  })

  afterAll(async () => {
    await client.close()
  })

  async function seedPlans() {
    const a = (await send('POST', 'plans', { name: 'Basic' })).body
    const b = (await send('POST', 'plans', { name: 'Pro' })).body
    return { a, b }
  }

  function linkWrites() {
    return queries.filter(
      q => (
        /\bmember_plans\b/i.test(q) &&
        /^\s*(insert|update|delete)\b/i.test(q)
      )
    )
  }

  for (const mode of ['whole', 'delta'] as const) {
    it(`links, keeps, replaces, unlinks, and leaves untouched a single through relation (${
      mode
    })`, async () => {
      const { a, b } = await seedPlans()
      const created = await send('POST', 'members', {
        name: 'Ada',
        plan: null
      })
      expect(created.status).toBe(201)
      expect(created.body.plan).toBeNull()
      const { id } = created.body
      let currentVersion = created.version

      const patch = async (data: Record<string, unknown>) => {
        const res = await send(
          'PATCH',
          `members/${id}`,
          mode === 'delta'
            ? { '#delta': true, ...data }
            : { name: 'Ada', ...data },
          mode === 'delta' ? currentVersion : undefined
        )
        if (res.version) currentVersion = res.version
        return res
      }

      // 1. Link to plan A:
      const linked = await patch({ plan: { id: a.id } })
      expect(linked.status).toBe(200)
      expect(linked.body.plan).toEqual({ id: a.id, name: 'Basic' })

      // 2. Sending the same record writes nothing to the link table:
      queries.length = 0
      const same = await patch({ plan: { id: a.id, name: 'Basic' } })
      expect(same.status).toBe(200)
      expect(same.body.plan).toEqual({ id: a.id, name: 'Basic' })
      expect(linkWrites()).toEqual([])

      // 3. Leaving the relation out changes nothing:
      queries.length = 0
      const omitted = await patch({ name: 'Ada Lovelace' })
      expect(omitted.status).toBe(200)
      expect(omitted.body.plan).toEqual({ id: a.id, name: 'Basic' })
      expect(linkWrites()).toEqual([])

      // 4. Replacing with plan B updates the link without deleting plan A:
      const replaced = await patch({ plan: { id: b.id } })
      expect(replaced.status).toBe(200)
      expect(replaced.body.plan).toEqual({ id: b.id, name: 'Pro' })
      const plansAfterReplace = await send('GET', 'plans')
      expect(plansAfterReplace.body).toEqual([a, b])

      // 5. Setting to null removes the link without deleting plan B:
      const unlinked = await patch({ plan: null })
      expect(unlinked.status).toBe(200)
      expect(unlinked.body.plan).toBeNull()
      const plansAfterUnlink = await send('GET', 'plans')
      expect(plansAfterUnlink.body).toEqual([a, b])

      // 6. Setting null again writes nothing to the link table:
      queries.length = 0
      const stillNull = await patch({ plan: null })
      expect(stillNull.status).toBe(200)
      expect(stillNull.body.plan).toBeNull()
      expect(linkWrites()).toEqual([])
    })
  }

  it('creates with a linked plan, deletes only the link with parent, and rejects invalid shapes', async () => {
    const { a, b } = await seedPlans()
    const created = await send('POST', 'members', {
      name: 'Grace',
      plan: { id: a.id }
    })
    expect(created.status).toBe(201)
    expect(created.body.plan).toEqual({ id: a.id, name: 'Basic' })

    // Invalid values (list, primitive, object without id) fail with 400:
    for (const bad of [[{ id: a.id }], 'bad', {}]) {
      const res = await send('PATCH', `members/${created.body.id}`, {
        plan: bad
      })
      expect(res.status).toBe(400)
    }

    // Deleting the member deletes the link row, never the plan:
    const del = await send('DELETE', `members/${created.body.id}`)
    expect(del.status).toBe(200)
    const plansAfterDelete = await send('GET', 'plans')
    expect(plansAfterDelete.body).toEqual([a, b])
  })

  it('inserts an inline related record with insertRelated on a single through relation', async () => {
    const { insertRecord } = await import('./save.ts')
    const memberId = await insertRecord(
      adapter,
      adapter.db,
      Member,
      { name: 'Linus', plan: { name: 'Enterprise' } },
      { graph: true, fromClient: false, insertRelated: true }
    )
    const loaded = await send('GET', `members/${memberId}`)
    expect(loaded.status).toBe(200)
    expect(loaded.body.plan).toMatchObject({ name: 'Enterprise' })
  })
})
