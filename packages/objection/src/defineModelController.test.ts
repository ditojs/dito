import {
  defineMixin,
  type HandlerContext
} from '@ditojs/next'
import { Model, type ModelProperties } from '@ditojs/server'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from '../../../tests/server/setup.ts'
import {
  defineModelController,
  type ModelControllerDefinition
} from './index.ts'
import { createRequest } from './test/createRequest.ts'

class Author extends Model {
  declare id: number
  declare name: string
  declare secret: string | null

  static override properties: ModelProperties = {
    name: { type: 'string', required: true, unique: 'name' },
    secret: { type: 'string', nullable: true, hidden: true }
  }

  static override scopes = {
    ada: (query: any) => query.where('name', 'like', 'Ada%'),
    grace: (query: any) => query.where('name', 'Grace')
  }
}

const allActions = {
  'get': true,
  'post': true,
  'get :id': true,
  'patch :id': true,
  'delete :id': true
} as const

describe('defineModelController()', () => {
  let app: ReturnType<typeof createTestApp>

  // The app and its database are shared, as they take long to start:
  beforeAll(async () => {
    app = createTestApp({ models: { Author } })
    await app.setup()
    await createTestDatabase(app)
  })

  beforeEach(async () => {
    await Author.query().truncate({ restart: true })
    await Author.query().insert([
      { name: 'Ada', secret: 'hidden' },
      { name: 'Grace' }
    ])
  })

  afterAll(() => destroyTestApp(app))

  function createAuthorsRequest(
    definition: Partial<ModelControllerDefinition> = { actions: allActions }
  ) {
    return createRequest(app, [
      defineModelController({
        model: Author,
        path: 'authors',
        authorize: true,
        ...definition
      })
    ])
  }

  const getNames = async () => {
    const authors = await Author.query().orderBy('id')
    return authors.map(({ name }) => name)
  }

  it('lists the records without their hidden properties', async () => {
    const { status, data } = await createAuthorsRequest()('GET', 'authors')
    expect(status).toBe(200)
    expect(data).toEqual([
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Grace' }
    ])
  })

  it('returns a record', async () => {
    const { status, data } = await createAuthorsRequest()('GET', 'authors/2')
    expect(status).toBe(200)
    expect(data).toEqual({ id: 2, name: 'Grace' })
  })

  it('resolves aliases of ids through `resolveId`', async () => {
    const request = createAuthorsRequest({
      resolveId: ({ id }) => (id === 'second' ? 2 : id),
      actions: {
        'get :id': true,
        'get :id/name': async ({ id, getRecord }) => ({
          id,
          name: (await getRecord()).name
        })
      }
    })
    expect((await request('GET', 'authors/second')).data.name).toBe('Grace')
    expect((await request('GET', 'authors/second/name')).data).toEqual({
      id: 2,
      name: 'Grace'
    })
    expect((await request('GET', 'authors/1')).data.name).toBe('Ada')
    expect((await request('GET', 'authors/other')).status).toBe(400)
  })

  it('creates a record', async () => {
    const { status, headers, data } = await createAuthorsRequest()(
      'POST',
      'authors',
      { name: 'Edsger' }
    )
    expect(status).toBe(201)
    expect(headers.get('Location')).toBe('/api/authors/3')
    expect(data).toEqual({ id: 3, name: 'Edsger' })
    expect(await getNames()).toEqual(['Ada', 'Grace', 'Edsger'])
  })

  it('patches the properties that the body holds', async () => {
    const { status, data } = await createAuthorsRequest()(
      'PATCH',
      'authors/1',
      {
        name: 'Ada Lovelace'
      }
    )
    expect(status).toBe(200)
    expect(data).toEqual({ id: 1, name: 'Ada Lovelace' })
    const author = await Author.query().findById(1)
    expect(author!.secret).toBe('hidden')
  })

  it('deletes a record', async () => {
    const { status, data } = await createAuthorsRequest()('DELETE', 'authors/1')
    expect(status).toBe(200)
    expect(data).toEqual({ count: 1 })
    expect(await getNames()).toEqual(['Grace'])
  })

  it('only routes the actions that the controller or its mixins list', async () => {
    const request = createAuthorsRequest({
      mixins: [defineMixin({ actions: { 'get :id': true } })],
      actions: { get: true }
    })
    expect((await request('GET', 'authors')).status).toBe(200)
    expect((await request('GET', 'authors/1')).status).toBe(200)
    expect((await request('POST', 'authors', { name: 'x' })).status).toBe(404)
    expect((await request('DELETE', 'authors/1')).status).toBe(404)
  })

  it('runs the default handler as `next()` of own ones', async () => {
    const request = createAuthorsRequest({
      actions: {
        'get :id': async ({ next }) => {
          const author = (await next()) as Author
          return { greeting: `Hello ${author.name}` }
        },
        'post': async context => {
          context.body = { name: context.body.name.trim() }
          return context.next()
        }
      }
    })
    expect((await request('GET', 'authors/1')).data).toEqual({
      greeting: 'Hello Ada'
    })
    const { status, data } = await request('POST', 'authors', { name: ' x ' })
    expect(status).toBe(201)
    expect(data).toEqual({ id: 3, name: 'x' })
  })

  it.each([
    ['GET', undefined],
    ['PATCH', { name: 'x' }],
    ['DELETE', undefined]
  ])('answers %s of missing records with 404', async (method, body) => {
    const { status, data } = await createAuthorsRequest()(
      method,
      'authors/9',
      body
    )
    expect(status).toBe(404)
    expect(data.message).toBe(`'Author' model with id 9 not found`)
  })

  it.each([
    ['GET', undefined],
    ['PATCH', { name: 'x' }],
    ['DELETE', undefined]
  ])('answers %s with invalid ids with 400', async (method, body) => {
    const { status, data } = await createAuthorsRequest()(
      method,
      'authors/x',
      body
    )
    expect(status).toBe(400)
    expect(data.type).toBe('ModelValidation')
    expect(Object.keys(data.errors)).toEqual(['id'])
  })

  it('answers invalid data with the errors of its fields', async () => {
    const request = createAuthorsRequest()
    const created = await request('POST', 'authors', { name: 1 })
    expect(created.status).toBe(400)
    expect(created.data).toMatchObject({
      type: 'ModelValidation',
      status: 400,
      errors: { name: [{ keyword: 'type' }] }
    })
    const patched = await request('PATCH', 'authors/1', { name: 1 })
    expect(patched.status).toBe(400)
    expect(patched.data.errors).toHaveProperty('name')
    expect(await getNames()).toEqual(['Ada', 'Grace'])
  })

  describe('in record actions', () => {
    it('converts the id, also for middleware', async () => {
      const ids: unknown[] = []
      const request = createAuthorsRequest({
        middleware: async (c, next) => {
          ids.push(c.var.id)
          await next()
        },
        actions: {
          'get :id/id': ({ id }) => ({ id }),
          'get named/:id': ({ id, params }) => ({ id, params })
        }
      })
      expect((await request('GET', 'authors/1/id')).data).toEqual({ id: 1 })
      const { status, data } = await request('GET', 'authors/x/id')
      expect(status).toBe(400)
      expect(Object.keys(data.errors)).toEqual(['id'])
      // Only paths that start with `:id` address a record:
      expect((await request('GET', 'authors/named/x')).data).toEqual({
        params: { id: 'x' }
      })
      expect(ids).toEqual([1, undefined])
    })

    it('loads the record again after changes', async () => {
      const request = createAuthorsRequest({
        actions: {
          'post :id/rename': async ({ em, id, getRecord }) => {
            const { name } = await getRecord()
            await Author.query(em)
              .findById(id)
              .patch({ name: `${name} L.` })
            return getRecord()
          }
        }
      })
      const { status, data } = await request('POST', 'authors/1/rename')
      expect(status).toBe(200)
      expect(data).toEqual({ id: 1, name: 'Ada L.' })
      expect((await request('POST', 'authors/9/rename')).status).toBe(404)
    })
  })

  it('replaces the scope of the controller for an action', async () => {
    const getRecord = {
      handler: ({ getRecord }: HandlerContext) => getRecord()
    }
    const request = createAuthorsRequest({
      scope: 'ada',
      mixins: [defineMixin({ scope: 'grace', actions: { 'get :id': true } })],
      actions: {
        'get': { scope: 'grace' },
        'get :id/ada': getRecord,
        'get :id/grace': { ...getRecord, scope: 'grace' }
      }
    })
    const { data } = await request('GET', 'authors')
    expect(data).toEqual([{ id: 2, name: 'Grace' }])
    for (const [path, status] of [
      // The scope of the controller wins over the one of its mixins:
      ['authors/1', 200],
      ['authors/2', 404],
      ['authors/1/ada', 200],
      ['authors/2/ada', 404],
      ['authors/1/grace', 404],
      ['authors/2/grace', 200]
    ] as const) {
      expect((await request('GET', path)).status).toBe(status)
    }
  })

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['a list', [{ name: 'x' }]]
  ])('answers writes of %s with 400', async (name, body) => {
    const request = createAuthorsRequest()
    for (const [method, path] of [
      ['POST', 'authors'],
      ['PATCH', 'authors/1']
    ]) {
      const { status, data } = await request(method, path, body)
      expect(status).toBe(400)
      expect(data.type).toBe('BodyValidation')
    }
    expect(await getNames()).toEqual(['Ada', 'Grace'])
  })
})
