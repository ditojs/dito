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
  defineModelController,
  defineTextFilter,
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

  static override scopes = {
    modern: (query: any) => query.where('year', '>', 1950),
    titleOnly: (query: any) => query.select('title')
  }
}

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
    const request = createRequest(app, [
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
    expect(await getTitles('order=year%20desc&limit=1')).toEqual([
      'Neuromancer'
    ])
    expect((await get('books?order=isbn')).status).toBe(400)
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
        app,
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
      const request = createRequest(app, [
        defineModelController({
          model: Novel,
          path: 'novels',
          authorize: true,
          filters: { search: defineTextFilter(['title', 'isbn']) },
          modify(novels) {
            query = novels.resolve([])
          },
          actions: { get: true }
        })
      ])
      await request('GET', 'novels?filter=search:"starts-with","100%"')
      const { sql, bindings } = query!.toKnexQuery().toSQL().toNative()
      expect(sql).toBe(
        'select `Novel`.* from `Novel` where ' +
        '(LOWER(`title`) LIKE ? ESCAPE ? or LOWER(`isbn`) LIKE ? ESCAPE ?) ' +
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
      expect(await getStatus('filter=since', { filters })).toBe(400)
      expect(await getStatus('filter=since:"1900', { filters })).toBe(400)
      expect(
        await getStatus('filter=since:1900', { filters, allowParam: 'order' })
      ).toBe(400)
      expect(
        await getStatus('filter[]=since:1900', {
          filters,
          allowParam: ['filter', 'order']
        })
      ).toBe(200)
    })
  })

  it('applies the scope of the controller to all reads', async () => {
    const definition = { scope: 'modern' }
    expect(await getTitles('order=year', definition)).toEqual([
      'Dune',
      'Neuromancer'
    ])
    expect((await get('books/1', definition)).status).toBe(404)
    expect((await get('books/2', definition)).status).toBe(200)
  })

  it('applies the scopes that requests may use', async () => {
    const path = 'books/2?scope=titleOnly'
    const { data } = await get(path, { allowScope: 'titleOnly' })
    expect(data).toEqual({ title: 'Dune' })
    expect((await get(path, { allowScope: true })).data).toEqual(data)
    // None by default:
    expect(await get(path)).toMatchObject({
      status: 400,
      data: { message: `Query scope 'titleOnly' is not allowed.` }
    })
  })

  it('refuses the names of object methods as scopes and properties', async () => {
    for (const query of [
      'scope=toString', 'order=__proto__', 'order=toString'
    ]) {
      expect((await get(`books?${query}`)).status).toBe(400)
    }
  })

  it('restricts what requests may use', async () => {
    const getStatus = async (
      query: string,
      definition: Partial<ModelControllerDefinition>
    ) => (await get(`books?${query}`, definition)).status
    const scoped = { scope: 'modern', allowScope: [] }
    expect(await getStatus('scope=titleOnly', scoped)).toBe(400)
    expect(await getStatus('scope=modern', scoped)).toBe(200)
    expect(await getStatus('scope=titleOnly', { allowScope: false })).toBe(400)
    expect(await getStatus('limit=1', { allowParam: ['order'] })).toBe(400)
    expect(await getStatus('order=year', { allowParam: 'order' })).toBe(200)
    expect(await getStatus('unknown=1', {})).toBe(400)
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
    expect(await getStatus('offset=1', 3)).toBe(200)
    expect(await getStatus('range=0,2', 3)).toBe(200)
    expect(await getStatus('range=1,4', 3)).toBe(400)
    expect(await getStatus('limit=3', 3)).toBe(200)
    expect(await getStatus('limit=4', 3)).toBe(400)
    // Whichever of the two comes last applies:
    expect(await getStatus('range=0,1&limit=4', 3)).toBe(400)
    expect(await getStatus('limit=4&range=0,1', 3)).toBe(400)
    // Also in the array notation that axios sends:
    expect(await getStatus('range[]=0,2', 3)).toBe(200)
    expect(await getStatus('range[]=0,3', 3)).toBe(400)
    expect(await getStatus('range[]=0&range[]=3', 3)).toBe(400)
    expect(await getStatus('limit[]=3', 3)).toBe(200)
    expect(await getStatus('limit[]=4', 3)).toBe(400)
    expect(await getStatus('range=0,3', Infinity)).toBe(200)
    expect(await getStatus('', Infinity)).toBe(200)
    // 1000 by default:
    expect(await getStatus('range=0,999')).toBe(200)
    expect(await getStatus('range=0,1000')).toBe(400)
  })

  it.each([
    'range=-5,3',
    'range=3,1',
    'range=,',
    'range=1',
    'range=1.5,3',
    'limit=-1',
    'limit=two',
    'limit=',
    'offset=-1',
    'offset=1.5'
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
      await getTitles('shout=true&order=year&limit=1', definition)
    ).toEqual(
      ['EMMA']
    )
  })
})
