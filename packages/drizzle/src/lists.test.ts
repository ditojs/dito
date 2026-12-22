import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { z } from 'zod'
import { Application } from '@ditojs/app'
import { createApi, createHono, type User } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import {
  defineListAction,
  defineModelController,
  type ModelControllerDefinition
} from './controller.ts'
import {
  defineDateRangeFilter,
  defineFilter,
  defineTextFilter,
  type Filter
} from './filters.ts'
import {
  Book,
  books,
  ddl,
  Edition,
  Genre,
  Imprint,
  Printing
} from './test/demo-schema.ts'
import type { Find } from './types.ts'

// The books keep the year of their first edition in `order`:
const filters = {
  // A schema alone filters by the column of its name:
  order: z.number().int(),
  since: defineFilter({
    schema: z.number().int(),
    where: ({ value }) => ({ order: { gte: value } })
  }),
  // Several arguments arrive as strings, and `null` as '':
  years: defineFilter({
    schema: z.tuple([z.coerce.number(), z.coerce.number()]),
    where: ({ value: [from, to] }) => ({ order: { gte: from, lte: to } })
  }),
  classic: defineFilter({
    schema: z.boolean(),
    where: ({ value }) => (value ? { order: 1815 } : undefined)
  }),
  ownYear: defineFilter({
    schema: z.boolean(),
    where: ({ value, user }) => (value ? { order: user!.id } : undefined)
  }),
  // Filters can find with SQL:
  short: defineFilter({
    schema: z.number().int(),
    where: ({ value }) => ({
      RAW: table => sql`length(${table.name}) <= ${value}`
    })
  }),
  name: defineTextFilter(),
  search: defineTextFilter(['name', 'isbn']),
  createdAt: defineDateRangeFilter(),
  added: defineDateRangeFilter('createdAt')
}

describe('Drizzle lists of model controllers', () => {
  let client: PGlite
  let app: Application
  let adapter: DrizzleAdapter
  let storageDir: string
  let user: User | null = null

  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(ddl)
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-'))
    adapter = createDrizzleAdapter({
      models: { Book, Edition, Printing, Imprint, Genre },
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: {
        log: false,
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
    await adapter.db.insert(books).values(
      [
        ['Emma', 'isbn-emma', 1815, '2026-01-10'],
        ['Dune', 'isbn-dune', 1965, '2026-02-10'],
        ['Ulysses', '100%', 1922, '2025-12-10'],
        ['Neuromancer', 'isbn-neuromancer', 1984, '2026-03-10']
      ].map(([name, isbn, order, createdAt]) => ({
        name: name as string,
        isbn: isbn as string,
        slug: (name as string).toLowerCase(),
        revision: [1, 0] as [number, number],
        order: order as number,
        createdAt: new Date(createdAt as string)
      }))
    )
  })

  afterAll(async () => {
    await client.close()
    await fs.rm(storageDir, { recursive: true, force: true })
  })

  function get(
    query: string,
    definition: Partial<ModelControllerDefinition> = { filters }
  ) {
    const hono = createHono()
    hono.route(
      '/api',
      createApi({
        users: { getUser: () => user },
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            authorize: true,
            actions: { get: true },
            ...definition
          })
        ]
      })
    )
    return hono.fetch(new Request(`http://localhost/api/books?${query}`))
  }

  async function getNames(
    query: string,
    definition?: Partial<ModelControllerDefinition>
  ) {
    const res = await get(`${query}&order=order`, definition)
    expect(res.status).toBe(200)
    const data = await res.json()
    const rows: { name: string }[] = data.results ?? data
    return rows.map(({ name }) => name)
  }

  const getStatus = async (
    query: string,
    definition?: Partial<ModelControllerDefinition>
  ) => (await get(query, definition)).status

  it('sends the total with a range', async () => {
    const res = await get('order=order&range=1,2')
    const { total, results } = await res.json()
    expect(total).toBe(4)
    expect(results.map(({ name }: { name: string }) => name)).toStrictEqual([
      'Ulysses',
      'Dune'
    ])
  })

  it('orders records', async () => {
    expect(await getNames('')).toStrictEqual([
      'Emma',
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
    const res = await get('order=order%20desc&order=name')
    expect(
      (await res.json()).map(({ name }: { name: string }) => name)
    ).toStrictEqual(['Neuromancer', 'Dune', 'Ulysses', 'Emma'])
    // Repeated order entries stay a list (first order on the same column wins),
    // also with `order[]`:
    const repeated = await get('order=order%20asc&order=order%20desc')
    expect(
      (await repeated.json()).map(({ name }: { name: string }) => name)
    ).toStrictEqual(['Emma', 'Ulysses', 'Dune', 'Neuromancer'])
    const arrayOrder = await get('order[]=order%20desc&order[]=name%20asc')
    expect(
      (await arrayOrder.json()).map(({ name }: { name: string }) => name)
    ).toStrictEqual(['Neuromancer', 'Dune', 'Ulysses', 'Emma'])
    // Not by hidden columns, or ones that the model doesn't have:
    for (const query of ['order=internalNote', 'order=year']) {
      expect(await getStatus(query)).toBe(400)
    }
  })

  it('rejects invalid order directions', async () => {
    const res = await get('order=order%20up')
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(`Invalid order direction: 'up'.`)
  })

  it('orders null values first or last', async () => {
    const [undated] = await adapter.db
      .insert(books)
      .values({
        name: 'Undated',
        isbn: 'isbn-undated',
        slug: 'undated',
        revision: [1, 0],
        order: null,
        createdAt: new Date('2026-04-10')
      })
      .returning()
    try {
      const namesFor = async (order: string) => {
        const res = await get(`order=${encodeURIComponent(order)}`)
        expect(res.status).toBe(200)
        return (await res.json()).map(({ name }: { name: string }) => name)
      }
      expect(await namesFor('order asc first')).toStrictEqual([
        'Undated',
        'Emma',
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
      expect(await namesFor('order asc last')).toStrictEqual([
        'Emma',
        'Ulysses',
        'Dune',
        'Neuromancer',
        'Undated'
      ])
      expect(await namesFor('order desc first')).toStrictEqual([
        'Undated',
        'Neuromancer',
        'Dune',
        'Ulysses',
        'Emma'
      ])
      expect(await namesFor('order desc last')).toStrictEqual([
        'Neuromancer',
        'Dune',
        'Ulysses',
        'Emma',
        'Undated'
      ])
    } finally {
      await adapter.db.delete(books).where(eq(books.id, undated.id))
    }
  })

  it('rejects invalid orders of null values', async () => {
    const res = await get('order=order%20asc%20never')
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(`Invalid nulls order: 'never'.`)
  })

  it.each([
    'range=-5,3',
    'range=3,1',
    'range=1',
    'range=1.5,3'
  ])('answers %s with 400', async query => {
    expect(await getStatus(query)).toBe(400)
  })

  it('answers range=, with 400', async () => {
    expect(await getStatus('range=,')).toBe(400)
  })

  it('ignores empty order and range parameters', async () => {
    const res = await get('order=&range=')
    expect(res.status).toBe(200)
    expect(await res.json()).toHaveLength(4)
  })

  it('takes ranges also in the array notation that axios sends', async () => {
    expect(await getStatus('range[]=0,2', { maxRows: 3 })).toBe(200)
    expect(await getStatus('range[]=0&range[]=2', { maxRows: 3 })).toBe(200)
    expect(await getStatus('range[]=0&range[]=3', { maxRows: 3 })).toBe(400)
    expect(await getStatus('range=0,9999&range[]=0,2', { maxRows: 3 })).toBe(
      400
    )
  })

  it('only takes `filter`, `order` and `range` from requests', async () => {
    const res = await get('unknown=1')
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(
      `Query parameter 'unknown' is not allowed.`
    )
    for (const query of ['limit=1', 'offset=1', 'scope=modern']) {
      expect(await getStatus(query)).toBe(400)
    }
  })

  it('lists at most `maxRows` rows', async () => {
    const getStatus = async (query: string, maxRows?: number) =>
      (await get(query, { maxRows })).status
    expect(await getStatus('', 4)).toBe(200)
    const res = await get('', { maxRows: 3 })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(
      'Unable to list more than 3 rows without a `range`.'
    )
    expect(await getStatus('range=0,2', 3)).toBe(200)
    expect(await getStatus('range=1,4', 3)).toBe(400)
    expect(await getStatus('range=0,3', Infinity)).toBe(200)
    expect(await getStatus('', Infinity)).toBe(200)
  })

  it('applies `find` of the controller, also as a function of the request', async () => {
    const modern: Find = { where: { order: { gt: 1950 } } }
    for (const find of [modern, () => modern]) {
      expect(await getNames('', { find })).toStrictEqual([
        'Dune',
        'Neuromancer'
      ])
    }
    user = { id: 1922 }
    try {
      const find: Find = ({ user }) => ({ where: { order: user!.id } })
      expect(await getNames('', { find })).toStrictEqual(['Ulysses'])
    } finally {
      user = null
    }
  })

  describe('with list actions', () => {
    const list = async (
      path: string,
      definition: Partial<ModelControllerDefinition>
    ) => {
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          controllers: [
            defineModelController({
              model: Book,
              path: 'books',
              authorize: true,
              filters,
              ...definition
            })
          ]
        })
      )
      const res = await hono.fetch(new Request(`http://localhost/api/${path}`))
      const data = await res.json()
      return res.status === 200
        ? (data.results ?? data).map(({ name }: { name: string }) => name)
        : res.status
    }

    it("lists the records of `find` on top of the controller's", async () => {
      const definition = {
        find: { where: { order: { gt: 1950 } } },
        actions: {
          'get early': defineListAction({ where: { order: { lt: 1980 } } }),
          'get late': defineListAction({
            find: { where: { order: { gt: 1980 } } }
          }),
          'get all': defineListAction()
        }
      }
      expect(await list('books/early', definition)).toStrictEqual(['Dune'])
      expect(await list('books/late', definition)).toStrictEqual([
        'Neuromancer'
      ])
      expect(await list('books/all?order=order', definition)).toStrictEqual([
        'Dune',
        'Neuromancer'
      ])
    })

    it('lists at most its own `maxRows` rows', async () => {
      const definition = {
        maxRows: 3,
        actions: {
          'get some': defineListAction(),
          'get few': defineListAction({ maxRows: 1 }),
          'get all': defineListAction({ maxRows: Infinity })
        }
      }
      expect(await list('books/some', definition)).toBe(400)
      expect(await list('books/some?range=0,2', definition)).toHaveLength(3)
      expect(await list('books/few?range=0,1', definition)).toBe(400)
      expect(await list('books/all', definition)).toHaveLength(4)
    })
  })

  describe('with a `query` in `find`', () => {
    const find: Find = {
      query: database => database.select().from(books).orderBy(books.order)
    }

    it('lists the records of the query, in ranges', async () => {
      expect(await getNames('', { find })).toStrictEqual([
        'Emma',
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
      const res = await get('range=1,2', { find })
      const { total, results } = await res.json()
      expect(total).toBe(4)
      expect(results.map(({ name }: { name: string }) => name)).toStrictEqual([
        'Ulysses',
        'Dune'
      ])
      expect((await get('', { find, maxRows: 3 })).status).toBe(400)
    })

    it('applies the filters and order of the request to the query', async () => {
      expect(
        await getNames('filter=since:1950', { find, filters })
      ).toStrictEqual(['Dune', 'Neuromancer'])

      // Keeps the query's order when no `order` is sent, and counts only the
      // filtered rows for `range`:
      const filtered = await get('filter=since:1900&range=0,1', {
        find,
        filters
      })
      expect(filtered.status).toBe(200)
      const { total, results } = await filtered.json()
      expect(total).toBe(3)
      expect(results.map(({ name }: { name: string }) => name)).toStrictEqual([
        'Ulysses',
        'Dune'
      ])

      // Applies request `order` and filters even when the query selects only
      // a subset of columns:
      const narrow: Find = {
        query: database =>
          database
            .select({ id: books.id, name: books.name })
            .from(books)
            .orderBy(books.order)
      }
      const ordered = await get('filter=since:1900&order=order%20desc', {
        find: narrow,
        filters
      })
      expect(ordered.status).toBe(200)
      expect(
        (await ordered.json()).map(({ name }: { name: string }) => name)
      ).toStrictEqual(['Neuromancer', 'Dune', 'Ulysses'])
    })
  })

  it('applies all filters of repeated parameters', async () => {
    expect(await getNames('filter=since:1900')).toStrictEqual([
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
    const query = 'filter=since:1900&filter=name:"contains","un"'
    expect(await getNames(query)).toStrictEqual(['Dune'])
    expect(
      await getNames(query.replaceAll('filter=', 'filter[]='))
    ).toStrictEqual(['Dune'])
  })

  it('filters by the column of a schema alone', async () => {
    expect(await getNames('filter=order:1965')).toStrictEqual(['Dune'])
    const res = await get('filter=order:"x"')
    expect(res.status).toBe(400)
    const { type, errors } = await res.json()
    expect(type).toBe('FilterValidation')
    expect(Object.keys(errors)).toStrictEqual(['order'])
  })

  it('finds any of the values of array schemas', async () => {
    const definition = { filters: { order: z.array(z.number().int()) } }
    const getByYears = (query: string) => getNames(query, definition)
    expect(await getByYears('filter=order:1965,1984')).toStrictEqual([
      'Dune',
      'Neuromancer'
    ])
    expect(await getByYears('filter=order:[1965,1984]')).toStrictEqual([
      'Dune',
      'Neuromancer'
    ])
    expect(await getByYears('filter=order:1965')).toStrictEqual(['Dune'])
    expect(await getByYears('filter=!order:1965,1984')).toStrictEqual([
      'Emma',
      'Ulysses'
    ])
    expect(await getByYears('filter=order:[]')).toStrictEqual([])
    expect(await getByYears('filter=!order:[]')).toHaveLength(4)
  })

  it('gives filters with several arguments an array of strings', async () => {
    expect(await getNames('filter=years:1900,1970')).toStrictEqual([
      'Ulysses',
      'Dune'
    ])
    expect(await getNames('filter=years:null,1900')).toStrictEqual(['Emma'])
    expect(await getStatus('filter=years:1900')).toBe(400)
  })

  it('skips filters whose `where` returns nothing', async () => {
    expect(await getNames('filter=classic:true')).toStrictEqual(['Emma'])
    expect(await getNames('filter=classic:false')).toHaveLength(4)
    expect(await getNames('filter=!classic:false')).toHaveLength(4)
  })

  it('finds with the SQL of filters', async () => {
    expect(await getNames('filter=short:4')).toStrictEqual(['Emma', 'Dune'])
    expect(await getNames('filter=!short:4')).toStrictEqual([
      'Ulysses',
      'Neuromancer'
    ])
  })

  it('negates filters with `!`', async () => {
    expect(await getNames('filter=!since:1900')).toStrictEqual(['Emma'])
    expect(await getNames('filter=!search:"u"')).toStrictEqual(['Emma'])
  })

  it('gives `where` the context of the request', async () => {
    user = { id: 1922 }
    try {
      expect(await getNames('filter=ownYear:true')).toStrictEqual(['Ulysses'])
    } finally {
      user = null
    }
  })

  it('filters texts, by the operators of the admin', async () => {
    const getTexts = (args: string) => getNames(`filter=name:${args}`)
    expect(await getTexts('"UN"')).toStrictEqual(['Dune'])
    expect(await getTexts('"contains","e"')).toStrictEqual([
      'Emma',
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
    expect(await getTexts('"","e"')).toHaveLength(4)
    expect(await getTexts('"starts-with","e"')).toStrictEqual(['Emma'])
    expect(await getTexts('"ends-with","e"')).toStrictEqual(['Dune'])
    expect(await getTexts('"equals","dune"')).toStrictEqual(['Dune'])
    expect(await getTexts('""')).toHaveLength(4)
    expect(await getTexts('"equals",""')).toHaveLength(4)
    expect(await getStatus('filter=name:"sounds-like","e"')).toBe(400)
    // In any of several columns, and without wildcards of its own:
    expect(await getNames('filter=search:"100%"')).toStrictEqual(['Ulysses'])
    expect(await getNames('filter=search:"%"')).toStrictEqual(['Ulysses'])
    expect(await getNames('filter=search:"_"')).toStrictEqual([])
    expect(await getNames('filter=search:"u"')).toStrictEqual([
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
  })

  it('filters ranges of dates, open on either side', async () => {
    const getDates = (args: string) => getNames(`filter=createdAt:${args}`)
    const [from, to] = ['"2026-02-01T00:00:00Z"', '"2026-03-01T00:00:00Z"']
    expect(await getDates(`${from},${to}`)).toStrictEqual(['Dune'])
    expect(await getDates(from)).toStrictEqual(['Dune', 'Neuromancer'])
    expect(await getDates(`${from},null`)).toStrictEqual([
      'Dune',
      'Neuromancer'
    ])
    expect(await getDates(`null,${to}`)).toStrictEqual([
      'Emma',
      'Ulysses',
      'Dune'
    ])
    expect(await getDates('null,null')).toHaveLength(4)
    expect(await getStatus('filter=createdAt:"soon"')).toBe(400)
    // On the column that the filter names:
    expect(await getNames(`filter=added:${from},${to}`)).toStrictEqual([
      'Dune'
    ])
  })

  it('only takes the filters of the controller', async () => {
    const res = await get('filter=before:1900')
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(`Unknown filter: 'before'.`)
    expect(await getStatus('filter=since:1900', {})).toBe(400)
    // Not the properties that objects inherit either:
    expect(await getStatus('filter=constructor:1')).toBe(400)
  })

  it('rejects filters without valid arguments', async () => {
    const res = await get('filter=since:"1900')
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(`Invalid filter: 'since:"1900'.`)
    expect(await getStatus('filter=since')).toBe(400)
  })

  it('collects the full Zod issues of all filters', async () => {
    const res = await get('filter=since:1800&filter=createdAt:"soon"', {
      filters: {
        ...filters,
        since: defineFilter({
          schema: z.number().int().min(1900),
          where: ({ value }) => ({ order: { gte: value } })
        })
      }
    })
    expect(res.status).toBe(400)
    const { type, errors } = await res.json()
    expect(type).toBe('FilterValidation')
    expect(Object.keys(errors).sort()).toStrictEqual(['createdAt', 'since'])
    expect(errors.since[0]).toMatchObject({
      keyword: 'too_small'
    })
  })

  it('awaits filters whose `where` is async', async () => {
    const definition: { filters: Record<string, Filter> } = {
      filters: {
        before: defineFilter({
          schema: z.number().int(),
          where: async ({ value }) => ({ order: { lt: value } })
        })
      }
    }
    expect(await getNames('filter=before:1900', definition)).toStrictEqual([
      'Emma'
    ])
  })

  it('checks record existence on get :id before custom handlers run', async () => {
    const [modernBook] = await adapter.db
      .select()
      .from(books)
      .where(eq(books.name, 'Dune'))
    const [oldBook] = await adapter.db
      .select()
      .from(books)
      .where(eq(books.name, 'Emma'))
    const hono = createHono().route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            model: Book,
            path: 'books',
            authorize: true,
            find: { where: { order: { gte: 1950 } } },
            actions: {
              'get :id': ({ id }) => ({ id, ok: true })
            }
          })
        ]
      })
    )
    const okRes = await hono.fetch(
      new Request(`http://localhost/api/books/${modernBook.id}`)
    )
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toEqual({ id: modernBook.id, ok: true })
    const missingRes = await hono.fetch(
      new Request(`http://localhost/api/books/${oldBook.id}`)
    )
    expect(missingRes.status).toBe(404)
  })
})
