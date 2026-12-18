import {
  HttpError,
  defineMixin,
  type HandlerContext,
  type RequestContext
} from '@ditojs/server'
import { Model, type ModelProperties } from '@ditojs/app'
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
    definition: Partial<ModelControllerDefinition> = { actions: allActions },
    user: { id: number } | null = null
  ) {
    return createRequest(
      app,
      [
        defineModelController({
          model: Author,
          path: 'authors',
          authorize: true,
          ...definition
        })
      ],
      { users: { getUser: () => user } }
    )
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
        'get :id/name': async ({ id, fetchRecord }) => ({
          id,
          name: (await fetchRecord()).name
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

  it('responds with 401 or 404 if `resolveId` finds no id', async () => {
    const getStatus = async (path: string, user: { id: number } | null) =>
      (
        await createAuthorsRequest(
          {
            resolveId: ({ user, id }) => (id === 'self' ? user?.id : undefined),
            authorize: ({ user, id }) => user?.id === id,
            actions: { 'get :id': true }
          },
          user
        )('GET', path)
      ).status
    expect(await getStatus('authors/self', null)).toBe(401)
    expect(await getStatus('authors/self', { id: 1 })).toBe(200)
    expect(await getStatus('authors/latest', { id: 1 })).toBe(404)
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

  it('throws for the reserved action of the record version', () => {
    expect(() =>
      createAuthorsRequest({
        actions: { 'get :id/record-version': () => null }
      })
    ).toThrow(`Invalid action: 'get :id/record-version' is reserved.`)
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
          'post :id/rename': async ({ em, id, fetchRecord }) => {
            const { name } = await fetchRecord()
            await Author.query(em)
              .findById(id)
              .patch({ name: `${name} L.` })
            return fetchRecord()
          }
        }
      })
      const { status, data } = await request('POST', 'authors/1/rename')
      expect(status).toBe(200)
      expect(data).toEqual({ id: 1, name: 'Ada L.' })
      expect((await request('POST', 'authors/9/rename')).status).toBe(404)
    })
  })

  describe('`createQuery()`', () => {
    const listNames = async ({ createQuery }: HandlerContext) =>
      (await createQuery().orderBy('id')).map(({ name }) => name)

    it('queries through `scope` and `modify` of the action', async () => {
      const request = createAuthorsRequest({
        scope: 'ada',
        actions: {
          'get names': listNames,
          'get graces': { scope: 'grace', handler: listNames },
          'get none': {
            modify: query => query.where('name', 'Grace'),
            handler: listNames
          }
        }
      })
      // The parameters of the request are left to the default handlers:
      const url = 'authors/names?scope=grace&limit=0'
      expect((await request('GET', url)).data).toEqual(['Ada'])
      expect((await request('GET', 'authors/graces')).data).toEqual(['Grace'])
      expect((await request('GET', 'authors/none')).data).toEqual([])
    })

    it('creates a new query on each call, open to other scopes', async () => {
      const request = createAuthorsRequest({
        actions: {
          'get names': async ({ createQuery }) => ({
            grace: (await createQuery().withScope('grace')).length,
            all: (await createQuery()).length
          })
        }
      })
      expect((await request('GET', 'authors/names')).data).toEqual({
        grace: 1,
        all: 2
      })
    })

    it('queries in the transaction of the action', async () => {
      const request = createAuthorsRequest({
        actions: {
          'post rename': async ({ createQuery }) => {
            await createQuery().patch({ name: 'Eve' })
            throw new HttpError(409)
          }
        }
      })
      expect((await request('POST', 'authors/rename')).status).toBe(409)
      expect(await getNames()).toEqual(['Ada', 'Grace'])
    })

    it('is in `c.var` for the middleware of the controller', async () => {
      const request = createAuthorsRequest({
        middleware: async (c, next) => {
          c.header('Count', `${(await c.var.createQuery()).length}`)
          await next()
        },
        actions: { get: true }
      })
      const { headers } = await request('GET', 'authors')
      expect(headers.get('Count')).toBe('2')
    })
  })

  describe('with `modify`', () => {
    // Only find the authors whose name starts with the one of the request:
    const definition: Partial<ModelControllerDefinition> = {
      modify: (query, { c }) =>
        query.where('name', 'like', `${c.req.header('Name')}%`),
      actions: {
        ...allActions,
        'get :id/record': ({ fetchRecord }) => fetchRecord()
      }
    }
    const headers = { Name: 'Ada' }

    it('restricts the list by the request', async () => {
      const request = createAuthorsRequest(definition)
      const { data } = await request('GET', 'authors', undefined, headers)
      expect(data).toEqual([{ id: 1, name: 'Ada' }])
    })

    it.each([false, true])(
      'only finds its records in record actions, with graph: %s',
      async graph => {
        const request = createAuthorsRequest({ ...definition, graph })
        for (const [method, path, body] of [
          ['GET', 'authors/2'],
          ['GET', 'authors/2/record'],
          ['PATCH', 'authors/2', { name: 'Grace H.' }],
          ['DELETE', 'authors/2']
        ] as const) {
          expect((await request(method, path, body, headers)).status).toBe(404)
        }
        expect(await getNames()).toEqual(['Ada', 'Grace'])
        const patch = { name: 'Ada L.' }
        const { status } = await request('PATCH', 'authors/1', patch, headers)
        expect(status).toBe(200)
        expect(await getNames()).toEqual(['Ada L.', 'Grace'])
      }
    )

    it('creates records', async () => {
      const request = createAuthorsRequest(definition)
      const { status, data } = await request(
        'POST',
        'authors',
        { name: 'Edsger' },
        { Name: 'Edsger' }
      )
      expect(status).toBe(201)
      expect(data).toEqual({ id: 3, name: 'Edsger' })
    })

    it.each([false, true])(
      'refuses saves that leave its records, with graph: %s',
      async graph => {
        const request = createAuthorsRequest({ ...definition, graph })
        const patch = { name: 'Grace H.' }
        const patched = await request('PATCH', 'authors/1', patch, headers)
        expect(patched.status).toBe(404)
        const post = { name: 'Edsger' }
        const posted = await request('POST', 'authors', post, headers)
        expect(posted.status).toBe(404)
        expect(await getNames()).toEqual(['Ada', 'Grace'])
      }
    )

    it('replaces that of the controller for an action', async () => {
      const request = createAuthorsRequest({
        ...definition,
        actions: {
          get: { modify: query => query.where('name', 'Grace') }
        }
      })
      const { data } = await request('GET', 'authors', undefined, headers)
      expect(data).toEqual([{ id: 2, name: 'Grace' }])
    })
  })

  it('gives `authorize` the id and the record of record actions', async () => {
    const isAda = async ({ id, fetchRecord }: RequestContext) => {
      const { name } = await fetchRecord()
      return id === 1 && name === 'Ada'
    }
    const request = createRequest(
      app,
      [
        defineModelController({
          model: Author,
          path: 'authors',
          authorize: true,
          scope: 'grace',
          actions: {
            'get :id': true,
            'patch :id': { authorize: isAda, scope: 'ada' },
            'post :id/rename': { authorize: isAda, handler: () => ({}) }
          }
        })
      ],
      { users: { getUser: () => ({ id: 1 }) } }
    )
    expect((await request('PATCH', 'authors/1', {})).status).toBe(200)
    // The record is found through the scope of the action:
    expect((await request('PATCH', 'authors/2', {})).status).toBe(404)
    expect((await request('POST', 'authors/2/rename')).status).toBe(403)
    expect((await request('POST', 'authors/1/rename')).status).toBe(404)
    expect((await request('POST', 'authors/x/rename')).status).toBe(400)
  })

  it('gives the functions of `authorize` lists the record', async () => {
    const isGrace = async ({ fetchRecord }: RequestContext) => (
      (await fetchRecord()).name === 'Grace'
    )
    const createUserRequest = (roles: string[]) =>
      createRequest(
        app,
        [
          defineModelController({
            model: Author,
            path: 'authors',
            authorize: ['admin', isGrace],
            actions: { 'get :id': true }
          })
        ],
        { users: { getUser: () => ({ id: 1, roles }) } }
      )
    const request = createUserRequest([])
    expect((await request('GET', 'authors/2')).status).toBe(200)
    expect((await request('GET', 'authors/1')).status).toBe(403)
    expect(
      (await createUserRequest(['admin'])('GET', 'authors/1')).status
    ).toBe(
      200
    )
  })

  it('replaces the scope of the controller for an action', async () => {
    const fetchRecord = {
      handler: ({ fetchRecord }: HandlerContext) => fetchRecord()
    }
    const request = createAuthorsRequest({
      scope: 'ada',
      mixins: [defineMixin({ scope: 'grace', actions: { 'get :id': true } })],
      actions: {
        'get': { scope: 'grace' },
        'get :id/ada': fetchRecord,
        'get :id/grace': { ...fetchRecord, scope: 'grace' }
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
