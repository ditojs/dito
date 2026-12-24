import { sql } from 'drizzle-orm'
import { Application } from '@ditojs/app'
import { createDrizzleAdapter } from './adapter.ts'
import { findMany } from './loader.ts'
import { defineModel } from './model.ts'
import {
  Address,
  Customer,
  ddl,
  Order,
  OrderItem,
  schema
} from './test/demo-schema.ts'
import type { DrizzleDb, Row, Where } from './types.ts'
import { type TestClient, createTestClient, drizzle } from './test/database.ts'

// Genres, with names that the shapes of the model find:
const Genre = defineModel({
  schema,
  table: 'genres',
  properties: {
    nameLength: {
      sql: t => sql<number>`length(${t.name})`
    },
    upperName: {
      sql: t => sql<string>`upper(${t.name})`
    },
    isShortOrPoetry: {
      sql: t => sql<boolean>`length(${t.name}) <= 5 or ${t.name} = 'Poetry'`
    },
    optionalTag: {
      sql: t =>
        sql<string | null>`case when ${
          t.name
        } = 'Crime' then 'mystery' else null end`
    },
    jsLabel: {
      depends: ['name'],
      get: row => `Genre: ${row.name}`
    }
  },
  shapes: {
    crimes: { where: { name: 'Crime' } },
    // Shapes that are functions are called on each use:
    latest: () => ({ where: { id: latestId } })
  }
})

let latestId = 0

describe('Drizzle shapes', () => {
  let client: TestClient
  let db: DrizzleDb

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    const adapter = createDrizzleAdapter({
      models: { Genre, Customer, Address, Order, OrderItem },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db
    await db
      .insert(schema.genres)
      .values(
        ['Crime', 'Essay', 'Poetry', '100% Prose'].map(name => ({ name }))
      )
    await db.insert(schema.customers).values([
      { email: 'editor@example.com', passwordHash: 'hash' },
      { email: 'reader@example.com' }
    ])
    await db.insert(schema.orders).values({ orderNumber: 'ORD-1' })
  })

  afterAll(async () => {
    await client.close()
  })

  const getNames = async (where: Where) => {
    const rows = (await findMany(db, Genre, {
      shape: { where, orderBy: { id: 'asc' } }
    })) as Row[]
    return rows.map(({ name }) => name)
  }

  it('compares columns with the operators of `Where`', async () => {
    expect(await getNames({ name: { eq: 'Essay' } })).toStrictEqual(['Essay'])
    expect(await getNames({ name: { ne: 'Essay' } })).toStrictEqual([
      'Crime',
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ id: { gt: 2 } })).toStrictEqual([
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ id: { gte: 2, lt: 4 } })).toStrictEqual([
      'Essay',
      'Poetry'
    ])
    expect(await getNames({ id: { lte: 1 } })).toStrictEqual(['Crime'])
    expect(await getNames({ id: { in: [1, 3] } })).toStrictEqual([
      'Crime',
      'Poetry'
    ])
    expect(await getNames({ id: { notIn: [1, 3] } })).toStrictEqual([
      'Essay',
      '100% Prose'
    ])
  })

  it('matches patterns, with and without case', async () => {
    expect(await getNames({ name: { like: '%e%' } })).toStrictEqual([
      'Crime',
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ name: { like: 'c%' } })).toStrictEqual([])
    expect(await getNames({ name: { ilike: 'c%' } })).toStrictEqual(['Crime'])
    expect(await getNames({ name: { notLike: 'C%' } })).toStrictEqual([
      'Essay',
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ name: { notIlike: '%o%' } })).toStrictEqual([
      'Crime',
      'Essay'
    ])
    expect(await getNames({ name: { ilike: '100\\%%' } })).toStrictEqual([
      '100% Prose'
    ])
  })

  it('finds records with and without values', async () => {
    const getEmails = async (where: Where) => {
      const rows = (await findMany(db, Customer, {
        shape: { where, orderBy: { id: 'asc' } }
      })) as Row[]
      return rows.map(({ email }) => email)
    }
    expect(await getEmails({ passwordHash: { isNull: true } })).toStrictEqual([
      'reader@example.com'
    ])
    expect(
      await getEmails({ passwordHash: { isNotNull: true } })
    ).toStrictEqual(['editor@example.com'])
  })

  it('combines conditions with AND, OR and NOT', async () => {
    expect(
      await getNames({ OR: [{ name: 'Crime' }, { name: 'Poetry' }] })
    ).toStrictEqual(['Crime', 'Poetry'])
    expect(
      await getNames({ AND: [{ id: { gt: 1 } }, { id: { lt: 3 } }] })
    ).toStrictEqual(['Essay'])
    expect(await getNames({ NOT: { name: 'Crime' } })).toStrictEqual([
      'Essay',
      'Poetry',
      '100% Prose'
    ])
    // Several conditions of one object all apply:
    expect(
      await getNames({ id: { gt: 1 }, name: { ne: 'Poetry' } })
    ).toStrictEqual(['Essay', '100% Prose'])
    // Empty parts add no conditions of their own:
    expect(await getNames({ AND: [{}, { name: 'Crime' }] })).toStrictEqual([
      'Crime'
    ])
    expect(await getNames({ OR: [{}] })).toHaveLength(4)
    // Without conditions to negate, nothing is found:
    expect(await getNames({ NOT: [] as any })).toStrictEqual([])
  })

  it('finds with SQL, as a value or a function of the table', async () => {
    const { genres } = schema
    expect(
      await getNames({ RAW: sql`substr(${genres.name}, 1, 1) = 'P'` })
    ).toStrictEqual(['Poetry'])
    expect(
      await getNames({
        OR: [{ name: 'Crime' }, { RAW: table => sql`${table.id} > 3` }]
      })
    ).toStrictEqual(['Crime', '100% Prose'])
    expect(
      await getNames({ NOT: { RAW: sql`${genres.id} < 4` } })
    ).toStrictEqual(['100% Prose'])
  })

  it('finds related records with SQL', async () => {
    const [order] = await db.select().from(schema.orders)
    await db.insert(schema.orderItems).values(
      ['Pen', 'Paper', 'Ink'].map((name, index) => ({
        orderId: order.id,
        name,
        price: index + 1
      }))
    )
    const [found] = (await findMany(db, Order, {
      shape: {
        properties: { orderNumber: true },
        with: {
          orderItems: {
            properties: { name: true },
            where: { RAW: table => sql`${table.price} >= 2` },
            orderBy: { price: 'asc' }
          }
        }
      }
    })) as Row[]
    expect(found.orderItems).toStrictEqual([{ name: 'Paper' }, { name: 'Ink' }])
  })

  it('rejects comparisons that would find all records or none', async () => {
    const getError = (where: any) => getNames(where).catch(error => error)
    expect((await getError({ name: null })).message).toBe(
      `Invalid value to compare 'name' with: null. Use \`isNull\`.`
    )
    expect((await getError({ name: { eq: undefined } })).message).toBe(
      `Invalid value to compare 'name' with: undefined. Use \`isNull\`.`
    )
    expect((await getError({ id: [1, 2] })).message).toBe(
      `Invalid value to compare 'id' with: use \`in\`.`
    )
    expect((await getError({ name: { isNull: false } })).message).toMatch(
      /^Unsupported .*isNull/
    )
    expect((await getError({ name: { isNotNull: false } })).message).toMatch(
      /^Unsupported .*isNotNull/
    )
    expect((await getError({ name: { matches: 'C' } })).message).toBe(
      `Unsupported condition on 'name': 'matches'.`
    )
    expect((await getError({ year: 1965 })).message).toBe(
      `Unknown column of the model 'Genre': 'year'.`
    )
    expect((await getError({ jsLabel: 'Genre: Crime' })).message).toBe(
      `Unknown column of the model 'Genre': 'jsLabel'.`
    )
  })

  it('compares SQL computed properties with the operators of `Where`', async () => {
    expect(await getNames({ nameLength: 5 })).toStrictEqual(['Crime', 'Essay'])
    expect(await getNames({ nameLength: { eq: 6 } })).toStrictEqual(['Poetry'])
    expect(await getNames({ nameLength: { ne: 5 } })).toStrictEqual([
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ nameLength: { gt: 5, lte: 6 } })).toStrictEqual([
      'Poetry'
    ])
    expect(await getNames({ nameLength: { gte: 6 } })).toStrictEqual([
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ nameLength: { lt: 6 } })).toStrictEqual([
      'Crime',
      'Essay'
    ])
    expect(await getNames({ nameLength: { in: [6, 10] } })).toStrictEqual([
      'Poetry',
      '100% Prose'
    ])
    expect(await getNames({ nameLength: { notIn: [5, 10] } })).toStrictEqual([
      'Poetry'
    ])
    expect(await getNames({ upperName: { like: 'P%' } })).toStrictEqual([
      'Poetry'
    ])
    expect(await getNames({ upperName: { notLike: '%E%' } })).toStrictEqual([])
    expect(await getNames({ upperName: { ilike: '%prose' } })).toStrictEqual([
      '100% Prose'
    ])
    expect(await getNames({ upperName: { notIlike: '%o%' } })).toStrictEqual([
      'Crime',
      'Essay'
    ])
    expect(await getNames({ optionalTag: { isNotNull: true } })).toStrictEqual([
      'Crime'
    ])
    expect(await getNames({ optionalTag: { isNull: true } })).toStrictEqual([
      'Essay',
      'Poetry',
      '100% Prose'
    ])
    // Compound boolean SQL expressions keep their precedence when compared:
    expect(await getNames({ isShortOrPoetry: false })).toStrictEqual([
      '100% Prose'
    ])
    expect(await getNames({ NOT: { isShortOrPoetry: true } })).toStrictEqual([
      '100% Prose'
    ])
  })

  it('finds with the shapes that the model names', async () => {
    const getShapeNames = async (shape: string) =>
      ((await findMany(db, Genre, { shape })) as Row[]).map(
        ({ name }) => name
      )
    expect(await getShapeNames('crimes')).toStrictEqual(['Crime'])
    latestId = 2
    expect(await getShapeNames('latest')).toStrictEqual(['Essay'])
    latestId = 3
    expect(await getShapeNames('latest')).toStrictEqual(['Poetry'])
  })

  it('selects what a `query` selects, also properties without columns', async () => {
    const rows = (await findMany(db, Genre, {
      shape: {
        properties: { id: true, label: true },
        query: database =>
          database
            .select({ id: schema.genres.id, label: schema.genres.name })
            .from(schema.genres)
            .orderBy(schema.genres.id)
            .limit(1)
      }
    })) as Row[]
    expect(rows).toStrictEqual([{ id: 1, label: 'Crime' }])
  })

  it('rejects shapes that it cannot load', async () => {
    const getError = (shape: any) =>
      findMany(db, Order, { shape }).catch(error => error.message)
    expect(await getError({ properties: { total: false } })).toBe(
      "Unsupported value of the property 'total': only `true`."
    )
    expect(await getError({ properties: { discount: true } })).toBe(
      `Unknown property of the model 'Order': 'discount'.`
    )
    expect(await getError({ with: { invoices: true } })).toBe(
      `Unknown relation of the model 'Order': 'invoices'.`
    )
    expect(
      await getError({
        with: { orderItems: { query: async () => [] } }
      })
    ).toBe("Unsupported `query` in the shape of 'orderItems'.")
  })
})
