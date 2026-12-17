import { defineAction } from '@ditojs/server'
import { Model, type ModelProperties } from '@ditojs/app'
import { z } from 'zod'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from '../../../tests/app/setup.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './index.ts'
import { createRequest } from './test/createRequest.ts'

class Book extends Model {
  declare id: number
  declare title: string
  declare year: number

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    year: { type: 'integer', required: true },
    isbn: { type: 'string', nullable: true, hidden: true }
  }

  static override scopes = {
    modern: (query: any) => query.where('year', '>', 1950),
    titleOnly: (query: any) => query.select('title')
  }

  static override filters: any = {
    title: { filter: 'text', properties: ['title'] },
    since: (query: any, year: number) => query.where('year', '>=', year)
  }
}

describe('lists of model controllers', () => {
  let app: ReturnType<typeof createTestApp>

  beforeAll(async () => {
    app = createTestApp({ models: { Book } })
    await app.setup()
    await createTestDatabase(app)
    await Book.query().insert([
      { title: 'Emma', year: 1815 },
      { title: 'Dune', year: 1965 },
      { title: 'Ulysses', year: 1922 },
      { title: 'Neuromancer', year: 1984 }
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

  it('applies all filters of repeated parameters', async () => {
    expect(await getTitles('filter=since:1900&order=year')).toEqual([
      'Ulysses',
      'Dune',
      'Neuromancer'
    ])
    const filters = 'filter=since:1900&filter=title:"contains","un"'
    expect(await getTitles(filters)).toEqual(['Dune'])
    expect(await getTitles(filters.replaceAll('filter=', 'filter[]='))).toEqual(
      ['Dune']
    )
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

  it('applies the scope of the request', async () => {
    const { data } = await get('books/2?scope=titleOnly')
    expect(data).toEqual({ title: 'Dune' })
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
    const filtered = { allowFilter: 'title' }
    expect(await getStatus('filter=since:1900', filtered)).toBe(400)
    expect(await getStatus('filter=title:"contains","un"', filtered)).toBe(200)
    expect(await getStatus('limit=1', { allowParam: ['order'] })).toBe(400)
    expect(await getStatus('order=year', { allowParam: 'order' })).toBe(200)
    expect(await getStatus('unknown=1', {})).toBe(400)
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
