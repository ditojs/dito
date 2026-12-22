import { defineAction } from '@ditojs/server'
import {
  Model,
  type ModelProperties,
  type QueryBuilder
} from './index.ts'
import { z } from 'zod'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'
import {
  defineDateRangeFilter,
  defineFilter,
  defineListAction,
  defineModelController,
  defineTextFilter,
  type Find,
  type ModelControllerDefinition
} from './index.ts'
import { createRequest } from './test/createRequest.ts'

class Book extends Model {
  declare id: number
  declare title: string
  declare year: number
  declare isbn: string | null
  declare addedAt: Date | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    year: { type: 'integer', required: true },
    isbn: { type: 'string', nullable: true, hidden: true },
    addedAt: { type: 'datetime', nullable: true }
  }
}

const modern: Find = { where: { year: { gt: 1950 } } }

const filters = {
  // A schema alone filters by the property of its name:
  year: z.number().int(),
  since: defineFilter({
    schema: z.number().int(),
    where:
      ({ value }) =>
      query =>
        query.where('year', '>=', value)
  }),
  // Several arguments arrive as strings, and `null` as '':
  years: defineFilter({
    schema: z.tuple([z.coerce.number(), z.coerce.number()]),
    where:
      ({ value }) =>
      query =>
        query.whereBetween('year', value)
  }),
  classic: defineFilter({
    schema: z.boolean(),
    where: ({ value }) => (value ? { year: 1815 } : undefined)
  }),
  ownYear: defineFilter({
    schema: z.boolean(),
    where: ({ value, user }) => (value ? { year: user!.id } : undefined)
  }),
  title: defineTextFilter(),
  search: defineTextFilter(['title', 'isbn']),
  addedAt: defineDateRangeFilter()
}

describe('lists of model controllers', () => {
  let app: ReturnType<typeof createTestApp>

  beforeAll(async () => {
    app = createTestApp({ models: { Book } })
    await app.setup()
    await createTestDatabase(app)
    await Book.query().insert([
      { title: 'Emma', year: 1815, addedAt: new Date('2026-01-10') },
      { title: 'Dune', year: 1965, addedAt: new Date('2026-02-10') },
      { title: 'Ulysses', year: 1922, isbn: '100%', addedAt: null },
      { title: 'Neuromancer', year: 1984, addedAt: new Date('2026-03-10') }
    ])
  })

  afterAll(() => destroyTestApp(app))

  function get(
    path: string,
    definition: Partial<ModelControllerDefinition> = {}
  ) {
    const request = createRequest([
      defineModelController({
        model: Book,
        path: 'books',
        authorize: true,
        actions: { 'get': true, 'get :id': true, 'delete :id': true },
        ...definition
      })
    ])
    return request('GET', path)
  }

  async function getTitles(
    query: string,
    definition?: Partial<ModelControllerDefinition>
  ) {
    const { status, data } = await get(`books?${query}`, definition)
    expect(status).toBe(200)
    return data.map(({ title }: Book) => title)
  }

  it('orders records', async () => {
    expect(await getTitles('order=year')).toEqual([
      'Emma',
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
    expect(await getTitles('order=year%20desc')).toEqual([
      'Neuromancer',
      'Dune',
      'Ulysses',
      'Emma'
    ])
    expect((await get('books?order=isbn')).status).toBe(400)
  })

  it('keeps all repeated order entries as a list, also with order[]', async () => {
    const check = async (query: string) => {
      let captured: QueryBuilder<Book> | undefined
      const request = createRequest([
        defineModelController({
          model: Book,
          path: 'books',
          authorize: true,
          find: {
            modify(books) {
              captured = books
            }
          },
          actions: { get: true }
        })
      ])
      expect((await request('GET', `books?${query}`)).status).toBe(200)
      return captured!.toKnexQuery().toSQL().toNative().sql
    }
    expect(await check('order=year%20asc&order=year%20desc')).toContain(
      'order by "Book"."year" asc, "Book"."year" desc'
    )
    expect(await check('order[]=year%20asc&order[]=title%20desc')).toContain(
      'order by "Book"."year" asc, "Book"."title" desc'
    )
  })

  it('orders null values as requested', async () => {
    expect(await getTitles('order=addedAt%20asc%20first')).toEqual([
      'Ulysses',
      'Emma',
      'Dune',
      'Neuromancer'
    ])
    expect(await getTitles('order=addedAt%20asc%20last')).toEqual([
      'Emma',
      'Dune',
      'Neuromancer',
      'Ulysses'
    ])
  })

  it('rejects invalid order directions and nulls orders', async () => {
    for (const query of [
      'order=year%20up',
      'order=year%20asc%20never',
      'order=year%20asc%20first%20extra'
    ]) {
      expect((await get(`books?${query}`)).status).toBe(400)
    }
    const { data } = await get('books?order=year%20up')
    expect(data.message).toBe(`Invalid order direction: 'up'.`)
    expect(data.type).toBeUndefined()
  })

  it('ignores empty order and range parameters', async () => {
    expect(await getTitles('order=&range=')).toHaveLength(4)
  })

  it('sends the total with a range', async () => {
    const { data } = await get('books?order=year&range=1,2')
    expect(data.total).toBe(4)
    expect(data.results.map(({ title }: Book) => title)).toEqual([
      'Ulysses',
      'Dune'
    ])
  })

  describe('with `filters`', () => {
    const getFiltered = (query: string) =>
      getTitles(`${query}&order=year`, { filters })
    const getStatus = async (
      query: string,
      definition: Partial<ModelControllerDefinition> = { filters }
    ) => (await get(`books?${query}`, definition)).status

    it('applies all filters of repeated parameters', async () => {
      expect(await getFiltered('filter=since:1900')).toEqual([
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
      const query = 'filter=since:1900&filter=title:"contains","un"'
      expect(await getFiltered(query)).toEqual(['Dune'])
      expect(
        await getFiltered(query.replaceAll('filter=', 'filter[]='))
      ).toEqual(
        ['Dune']
      )
    })

    it('filters by the property of a schema alone', async () => {
      expect(await getFiltered('filter=year:1965')).toEqual(['Dune'])
      const { status, data } = await get('books?filter=year:"x"', { filters })
      expect(status).toBe(400)
      expect(Object.keys(data.errors)).toEqual(['year'])
    })

    it('matches array schemas with whereIn', async () => {
      const arrayFilters = { year: z.array(z.number().int()) }
      const getByYears = (query: string) =>
        getTitles(`${query}&order=year`, { filters: arrayFilters })
      expect(await getByYears('filter=year:1965,1984')).toEqual([
        'Dune',
        'Neuromancer'
      ])
      expect(await getByYears('filter=year:[1965,1984]')).toEqual([
        'Dune',
        'Neuromancer'
      ])
      expect(await getByYears('filter=year:1965')).toEqual(['Dune'])
      expect(await getByYears('filter=!year:1965,1984')).toEqual([
        'Emma',
        'Ulysses'
      ])
      expect(await getByYears('filter=year:[]')).toEqual([])
      expect(await getByYears('filter=!year:[]')).toEqual([
        'Emma',
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
    })

    it('gives filters with several arguments an array of strings', async () => {
      expect(await getFiltered('filter=years:1900,1970')).toEqual([
        'Ulysses',
        'Dune'
      ])
      expect(await getFiltered('filter=years:null,1900')).toEqual(['Emma'])
      expect(await getStatus('filter=years:1900')).toBe(400)
    })

    it('skips filters whose `where` returns nothing', async () => {
      expect(await getFiltered('filter=classic:true')).toEqual(['Emma'])
      expect(await getFiltered('filter=classic:false')).toHaveLength(4)
    })

    it('negates filters with `!`', async () => {
      expect(await getFiltered('filter=!since:1900')).toEqual(['Emma'])
    })

    it('gives `where` the context of the request', async () => {
      const request = createRequest(
        [
          defineModelController({
            model: Book,
            path: 'books',
            authorize: true,
            actions: { get: true },
            filters
          })
        ],
        { users: { getUser: () => ({ id: 1922 }) } }
      )
      const { data } = await request('GET', 'books?filter=ownYear:true')
      expect(data.map(({ title }: Book) => title)).toEqual(['Ulysses'])
    })

    it('filters texts, by the operators of the admin', async () => {
      const getTexts = (args: string) => getFiltered(`filter=title:${args}`)
      expect(await getTexts('"UN"')).toEqual(['Dune'])
      expect(await getTexts('"contains","e"')).toEqual([
        'Emma',
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
      expect(await getTexts('"starts-with","e"')).toEqual(['Emma'])
      expect(await getTexts('"ends-with","e"')).toEqual(['Dune'])
      expect(await getTexts('"equals","dune"')).toEqual(['Dune'])
      expect(await getTexts('""')).toHaveLength(4)
      expect(await getStatus('filter=title:"sounds-like","e"')).toBe(400)
      // In any of several properties, and without wildcards of its own:
      expect(await getFiltered('filter=search:"100%"')).toEqual(['Ulysses'])
      expect(await getFiltered('filter=search:"%"')).toEqual(['Ulysses'])
      expect(await getFiltered('filter=search:"_"')).toEqual([])
      expect(await getFiltered('filter=search:"u"')).toEqual([
        'Ulysses',
        'Dune',
        'Neuromancer'
      ])
    })

    it('matches texts with `LIKE` on other databases', async () => {
      // Without a connection: the query resolves as it is, and only compiles.
      const app = createTestApp({
        knex: { client: 'better-sqlite3', useNullAsDefault: true }
      })
      class Novel extends Model {
        static override properties: ModelProperties = {
          title: { type: 'string' },
          isbn: { type: 'string' }
        }
      }
      app.adapter.addModel(Novel)
      let query: QueryBuilder<Novel> | undefined
      const request = createRequest([
        defineModelController({
          model: Novel,
          path: 'novels',
          authorize: true,
          filters: { search: defineTextFilter(['title', 'isbn']) },
          find: {
            modify(novels) {
              query = novels.resolve([])
            }
          },
          actions: { get: true }
        })
      ])
      await request('GET', 'novels?filter=search:"starts-with","100%"')
      const { sql, bindings } = query!.toKnexQuery().toSQL().toNative()
      expect(sql).toBe(
        'select `Novel`.* from `Novel` where ' +
        '(LOWER(`Novel`.`title`) LIKE ? ESCAPE ? ' +
        'or LOWER(`Novel`.`isbn`) LIKE ? ESCAPE ?) ' +
        'limit ?'
      )
      expect(bindings).toEqual(['100\\%%', '\\', '100\\%%', '\\', 1001])
    })

    it('filters ranges of dates, open on either side', async () => {
      const getDates = (args: string) => getFiltered(`filter=addedAt:${args}`)
      const [from, to] = ['"2026-02-01T00:00:00Z"', '"2026-03-01T00:00:00Z"']
      expect(await getDates(`${from},${to}`)).toEqual(['Dune'])
      expect(await getDates(`${from},null`)).toEqual(['Dune', 'Neuromancer'])
      expect(await getDates(`null,${to}`)).toEqual(['Emma', 'Dune'])
      expect(await getDates('null,null')).toHaveLength(4)
      expect(await getStatus('filter=addedAt:"soon"')).toBe(400)
    })

    it('only takes the filters of the controller', async () => {
      const { status, data } = await get('books?filter=before:1900', {
        filters
      })
      expect(status).toBe(400)
      expect(data.message).toBe(`Unknown filter: 'before'.`)
      expect(await getStatus('filter=since:1900', {})).toBe(400)
      const missingColon = await get('books?filter=since', { filters })
      expect(missingColon.status).toBe(400)
      expect(missingColon.data.message).toBe(`Invalid filter: 'since'.`)
      expect(await getStatus('filter=since:"1900', { filters })).toBe(400)
      // Hyphenated filter names work as well:
      expect(
        await getTitles('filter=published-since:1980', {
          filters: { 'published-since': filters.since }
        })
      ).toEqual(['Neuromancer'])
      // Also in the array notation that axios sends:
      expect(await getStatus('filter[]=since:1900', { filters })).toBe(200)
    })
  })

  it('applies `find` of the controller to all reads', async () => {
    for (const find of [
      modern,
      (() => ({ where: { year: { gt: 1950 } } })) satisfies Find,
      { modify: query => query.where('year', '>', 1950) } satisfies Find
    ]) {
      expect(await getTitles('order=year', { find })).toEqual([
        'Dune',
        'Neuromancer'
      ])
      expect((await get('books/1', { find })).status).toBe(404)
      expect((await get('books/2', { find })).status).toBe(200)
    }
  })

  it('replaces `orderBy` of `find` with the order of the request', async () => {
    const find = { orderBy: { year: 'desc' } } satisfies Find
    expect(await getTitles('', { find })).toEqual([
      'Neuromancer',
      'Dune',
      'Ulysses',
      'Emma'
    ])
    expect(await getTitles('order=title', { find })).toEqual([
      'Dune',
      'Emma',
      'Neuromancer',
      'Ulysses'
    ])
    expect(await getTitles('order=', { find })).toEqual([
      'Neuromancer',
      'Dune',
      'Ulysses',
      'Emma'
    ])
  })

  it('passes the context of the request to `find`', async () => {
    const request = createRequest(
      [
        defineModelController({
          model: Book,
          path: 'books',
          authorize: true,
          find: ({ user }) => ({ where: { year: user!.id } }),
          actions: { get: true }
        })
      ],
      { users: { getUser: () => ({ id: 1922 }) } }
    )
    const { data } = await request('GET', 'books')
    expect(data).toMatchObject([{ title: 'Ulysses' }])
  })

  it('refuses the names of object methods and graph reference props as properties', async () => {
    for (const query of [
      'order=__proto__',
      'order=toString',
      'order=%23id',
      'order=%23ref'
    ]) {
      expect((await get(`books?${query}`)).status).toBe(400)
    }
  })

  it('only takes `filter`, `order` and `range` from requests', async () => {
    const { status, data } = await get('books?unknown=1')
    expect(status).toBe(400)
    expect(data.message).toBe(`Query parameter 'unknown' is not allowed.`)
    for (const query of ['limit=1', 'offset=1', 'scope=modern']) {
      expect((await get(`books?${query}`)).status).toBe(400)
    }
    expect((await get('books?order=year')).status).toBe(200)
  })

  it('reads the parameters of lists only in lists', async () => {
    const { status, data } = await get('books/2?filter=since:2000', {
      filters
    })
    expect(status).toBe(200)
    expect(data.title).toBe('Dune')
  })

  describe('with list actions', () => {
    const list = async (
      path: string,
      definition: Partial<ModelControllerDefinition>
    ) => {
      const { status, data } = await get(path, { filters, ...definition })
      return status === 200
        ? (data.results ?? data).map(({ title }: Book) => title)
        : status
    }

    it("lists the records of `find` on top of the controller's", async () => {
      const definition = {
        find: modern,
        actions: {
          'get early': defineListAction({ where: { year: { lt: 1980 } } }),
          'get late': defineListAction({
            find: { where: { year: { gt: 1980 } } }
          }),
          'get all': defineListAction()
        }
      }
      expect(await list('books/early', definition)).toEqual(['Dune'])
      expect(await list('books/late', definition)).toEqual(['Neuromancer'])
      expect(await list('books/all?order=year', definition)).toEqual([
        'Dune',
        'Neuromancer'
      ])
      // An action with its own shape replaces the controller's `find.modify`:
      expect(
        await list('books/titles', {
          find: { modify: query => query.where('year', '>', 1950) },
          actions: {
            'get titles': defineListAction({
              properties: { title: true },
              orderBy: { title: 'asc' }
            })
          }
        })
      ).toEqual(['Dune', 'Emma', 'Neuromancer', 'Ulysses'])
    })

    it('applies the parameters of the request', async () => {
      const actions = { 'get all': defineListAction() }
      expect(
        await list('books/all?filter=since:1900&order=year%20desc&range=1,2', {
          actions
        })
      ).toEqual(['Dune', 'Ulysses'])
      expect(await list('books/all?unknown=1', { actions })).toBe(400)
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

    it('fetches the records for handlers', async () => {
      const definition = {
        find: modern,
        actions: {
          'get titles': async ({ fetchRecords }) => {
            const books: Book[] = await fetchRecords({
              find: { orderBy: { year: 'desc' } },
              maxRows: 2
            })
            return books.map(({ title }) => ({ title: title.toUpperCase() }))
          },
          'get :id/title': async ({ fetchRecord }) => [
            await fetchRecord({ properties: { title: true } }),
            await fetchRecord({ find: { where: { year: 0 } } }).catch(
              ({ status }) => ({ title: status })
            )
          ]
        }
      } satisfies Partial<ModelControllerDefinition>
      expect(await list('books/titles', definition)).toEqual([
        'NEUROMANCER',
        'DUNE'
      ])
      expect(await list('books/2/title', definition)).toEqual(['Dune', 404])
      expect(await list('books/1/title', definition)).toBe(404)
    })
  })

  it('lists at most `maxRows` rows', async () => {
    const getStatus = async (query: string, maxRows?: number) =>
      (await get(`books?${query}`, { maxRows })).status
    // 4 books:
    expect(await getStatus('', 4)).toBe(200)
    const { status, data } = await get('books', { maxRows: 3 })
    expect(status).toBe(400)
    expect(data.message).toBe(
      'Unable to list more than 3 rows without a `range`.'
    )
    expect(await getStatus('range=0,2', 3)).toBe(200)
    expect(await getStatus('range=1,4', 3)).toBe(400)
    // Also in the array notation that axios sends, checking the largest range:
    expect(await getStatus('range[]=0,2', 3)).toBe(200)
    expect(await getStatus('range[]=0,3', 3)).toBe(400)
    expect(await getStatus('range[]=0&range[]=3', 3)).toBe(400)
    expect(await getStatus('range=0,9999&range[]=0,2', 3)).toBe(400)
    expect(await getStatus('range=0,2&range[]=0,9999', 3)).toBe(400)
    expect(await getStatus('range=0,3', Infinity)).toBe(200)
    expect(await getStatus('', Infinity)).toBe(200)
    // 1000 by default:
    expect(await getStatus('range=0,999')).toBe(200)
    expect(await getStatus('range=0,1000')).toBe(400)
  })

  it('keeps the limit that `find` sets, whatever `maxRows` is', async () => {
    const find: Find = { modify: query => query.orderBy('year').limit(3) }
    expect(await getTitles('', { find, maxRows: 2 })).toEqual([
      'Emma',
      'Ulysses',
      'Dune'
    ])
  })

  it.each([
    'range=-5,3',
    'range=3,1',
    'range=,',
    'range=1',
    'range=1.5,3'
  ])('answers %s with 400', async query => {
    expect((await get(`books?${query}`)).status).toBe(400)
  })

  it('leaves the parameters of own schemas to their handlers', async () => {
    const definition = {
      actions: {
        get: defineAction({
          query: z.object({ shout: z.boolean() }),
          async handler({ query, next }) {
            const books = (await next()) as Book[]
            return books.map(({ title }) => ({
              title: query.shout ? title.toUpperCase() : title
            }))
          }
        })
      }
    }
    expect(
      await getTitles('shout=true&filter=year:1815', { filters, ...definition })
    ).toEqual(
      ['EMMA']
    )
  })
})
