import { Context, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import * as utils from '@ditojs/utils'
import {
  afterCommit,
  createApi,
  createValidationError,
  defineAction,
  defineController,
  defineMixin,
  HttpError,
  type ApiAdapter,
  type CreateApiOptions,
  type Authorize,
  type ControllerDefinition,
  type DitoContext,
  type HandlerContext,
  type Middleware,
  type ReportError,
  type RequestContext,
  type Transact,
  type User
} from './index.ts'
import { createErrorHandler, notFound } from './errors.ts'
import { setControllerAdapter } from './internal.ts'
import { createClient } from './test/client.ts'

declare module './index.ts' {
  interface DitoVariables {
    session?: string
  }
}

const admin: User = { id: 1, roles: ['admin'] }
const editor: User = { id: 2, roles: ['editor'] }

type Users = NonNullable<CreateApiOptions['users']>

interface SetupOptions
  extends Partial<CreateApiOptions>, Partial<ApiAdapter>, Partial<Users> {
  user?: User | null
}

// The Hono app, which routes the API below `/api`. `connect` and
// `transact` go to the adapter, whose `toHttpError()` maps
// `RangeError`, which stands for an error of the ORM.
function setup(
  controllers: ControllerDefinition[],
  {
    user = admin,
    getUser = async () => user,
    middleware,
    connect,
    transact,
    ...config
  }: SetupOptions = {}
) {
  const app = new Hono()
  app.route(
    '/api',
    createApi({
      controllers,
      users: { middleware, getUser },
      adapter: {
        connect,
        transact,
        toHttpError: ({ error }) =>
          error instanceof RangeError
            ? new HttpError(422, { type: 'OutOfRange', message: error.message })
            : undefined
      },
      onError: () => {},
      ...config
    })
  )
  app.onError(createErrorHandler())
  app.notFound(notFound)
  return app
}

// A transaction that records its steps instead of opening one. It sets
// `c.var.database` to 'trx' during `fn`.
function createTransaction() {
  const log: string[] = []
  const transact: Transact = async (c, fn) => {
    log.push('begin')
    const { database } = c.var
    c.set('database', 'trx')
    try {
      const result = await fn()
      log.push('commit')
      return result
    } catch (error) {
      log.push('rollback')
      throw error
    } finally {
      c.set('database', database)
    }
  }
  return { transact, log }
}

const request = (
  app: Hono,
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit
) => createClient(app.fetch).request(method, path, body, init)

const json = async (
  app: Hono,
  method: string,
  path: string,
  body?: unknown
) => (await request(app, method, path, body)).data

describe('routing', () => {
  it('matches static segments first, also across controllers', async () => {
    const api = setup([
      { path: 'fonts', authorize: true, actions: { 'get :id': () => 'font' } },
      {
        path: 'fonts/popular',
        authorize: true,
        actions: { get: () => 'popular' }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts/popular')).toBe('popular')
    expect(await json(api, 'GET', '/api/fonts/1')).toBe('font')
  })

  it('sets the action in `c.var` before its middleware', async () => {
    const seen: unknown[] = []
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        middleware: async (c, next) => {
          seen.push(c.var.action)
          await next()
        },
        actions: {
          'post :id/publish': ({ action }) => action
        }
      }
    ])
    const key = 'post :id/publish'
    expect(await json(api, 'POST', '/api/fonts/1/publish')).toBe(key)
    expect(seen).toEqual([key])
  })

  it('routes default verbs and actions with paths', async () => {
    const api = setup([
      defineController({
        path: 'fonts',
        authorize: true,
        actions: {
          'get': () => ['list'],
          'post': () => ({ id: 1 }),
          'get count': () => ({ count: 2 }),
          'get :id': ({ params: { id } }) => ({ id }),
          'post :id/publish': ({ params }) => ({ published: params.id })
        }
      })
    ])
    expect(await json(api, 'GET', '/api/fonts')).toEqual(['list'])
    expect((await request(api, 'POST', '/api/fonts')).status).toBe(200)
    expect(await json(api, 'GET', '/api/fonts/count')).toEqual({ count: 2 })
    expect(await json(api, 'GET', '/api/fonts/7')).toEqual({ id: '7' })
    expect(await json(api, 'POST', '/api/fonts/7/publish')).toEqual({
      published: '7'
    })
  })

  it('passes any id to the record actions as a string', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'get :id': ({ params: { id } }) => ({ id }),
          'post :id/publish': ({ params: { id } }) => ({ id })
        }
      }
    ])
    for (const id of ['abc', '1.5', 'x']) {
      expect(await json(api, 'GET', `/api/fonts/${id}`)).toEqual({ id })
    }
    expect(await json(api, 'POST', '/api/fonts/a/publish')).toEqual({
      id: 'a'
    })
  })

  it('leaves unknown paths to the app', async () => {
    const app = new Hono()
    app.route(
      '/',
      createApi({
        controllers: [
          { path: 'reset', authorize: true, actions: { get: () => 'reset' } }
        ]
      })
    )
    app.get('/page', c => c.text('page'))
    app.notFound(notFound)
    expect(await (await app.request('/reset')).json()).toBe('reset')
    expect(await (await app.request('/page')).text()).toBe('page')
    const response = await app.request('/reset/1')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ message: 'Not Found', status: 404 })
  })

  it('lets the last middleware of the app see the 404 of unknown paths', async () => {
    const app = new Hono()
    app.use(async (c, next) => {
      c.header('X-Before', 'yes')
      await next()
      c.header('X-After', String(c.res.status))
    })
    app.route('/api', createApi({ controllers: [] }))
    app.notFound(notFound)
    const { status, headers } = await app.request('/api/books')
    expect(status).toBe(404)
    expect([headers.get('X-Before'), headers.get('X-After')]).toEqual([
      'yes',
      '404'
    ])
  })

  it('runs the middleware of an API on its own actions only', async () => {
    const log: string[] = []
    const api = (name: string) =>
      createApi({
        controllers: [
          { path: 'items', authorize: true, actions: { get: () => name } }
        ],
        users: {
          middleware: async (_c, next) => {
            log.push(name)
            await next()
          },
          getUser: () => null
        }
      })
    const paths = ['/api/admin', '/api']
    for (const order of [paths, paths.toReversed()]) {
      const app = new Hono()
      for (const path of order) {
        app.route(path, api(path === '/api' ? 'main' : 'admin'))
      }
      log.length = 0
      expect(await (await app.request('/api/admin/items')).json()).toBe('admin')
      expect(await (await app.request('/api/items')).json()).toBe('main')
      expect((await app.request('/api/admin/other')).status).toBe(404)
      expect(log).toEqual(['admin', 'main'])
    }
  })

  it('answers HEAD as GET without a body', async () => {
    const handler = vi.fn(({ header }: HandlerContext) => {
      header('X-Total', '2')
      return ['a', 'b']
    })
    const api = setup([
      { path: 'fonts', authorize: true, actions: { get: handler } }
    ])
    const response = await request(api, 'HEAD', '/api/fonts')
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Total')).toBe('2')
    expect(response.data).toBeUndefined()
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('matches parameters with a pattern before plain parameters', async () => {
    const api = setup([
      {
        path: 'books',
        authorize: true,
        actions: {
          'get :slug': ({ params: { slug } }) => ({ slug }),
          'get :id{[0-9]+}': ({ params: { id } }) => ({ id })
        }
      }
    ])
    expect(await json(api, 'GET', '/api/books/12')).toEqual({ id: '12' })
    expect(await json(api, 'GET', '/api/books/emma')).toEqual({ slug: 'emma' })
  })

  it('matches static segments before parameters', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'get :id': ({ params: { id } }) => ({ id }),
          'get :id/:file': ({ params }) => params,
          'get subscribe': ({ params: { id } }) => ({
            subscribe: true,
            id: id ?? null
          }),
          'get :id/files': () => 'files',
          'get :id/:path{.+}': ({ params }) => params,
          'post :id': () => 'post',
          'post subscribe': () => 'subscribe'
        }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts/subscribe')).toEqual({
      subscribe: true,
      id: null
    })
    expect(await json(api, 'GET', '/api/fonts/3')).toEqual({ id: '3' })
    expect(await json(api, 'GET', '/api/fonts/3/files')).toBe('files')
    expect(await json(api, 'GET', '/api/fonts/3/a')).toEqual({
      id: '3',
      file: 'a'
    })
    expect(await json(api, 'GET', '/api/fonts/3/a/b.otf')).toEqual({
      id: '3',
      path: 'a/b.otf'
    })
    expect(await json(api, 'POST', '/api/fonts/subscribe')).toBe('subscribe')
  })

  it('routes the parameters of the controller path', async () => {
    const api = setup([
      defineController({
        path: 'pages/:pageId/child-pages',
        authorize: true,
        actions: {
          'get': ({ params }) => params,
          'get :id': ({ params }) => params
        }
      })
    ])
    expect(await json(api, 'GET', '/api/pages/3/child-pages')).toEqual({
      pageId: '3'
    })
    expect(await json(api, 'GET', '/api/pages/3/child-pages/4')).toEqual({
      pageId: '3',
      id: '4'
    })
  })

  it('normalizes static path segments by default', async () => {
    const api = setup([
      defineController({
        path: 'bookCategories',
        authorize: true,
        actions: {
          'get': () => 'list',
          'post :id/sendInvoice': ({ params }) => params,
          'get files/:filePath{.+}': ({ params }) => params
        },
        controllers: [
          defineController({
            path: ':categoryId/subCategories',
            authorize: true,
            actions: { get: ({ params }) => params }
          })
        ]
      })
    ])
    expect(await json(api, 'GET', '/api/book-categories')).toBe('list')
    expect((await request(api, 'GET', '/api/bookCategories')).status).toBe(404)
    expect(
      await json(api, 'POST', '/api/book-categories/5/send-invoice')
    ).toEqual({ id: '5' })
    expect(
      await json(api, 'GET', '/api/book-categories/files/a/MyFile.pdf')
    ).toEqual({ filePath: 'a/MyFile.pdf' })
    expect(
      await json(api, 'GET', '/api/book-categories/7/sub-categories')
    ).toEqual({ categoryId: '7' })
    expect(() =>
      setup([
        { path: 'bookCategories', authorize: true, actions: { get: () => 1 } },
        { path: 'book-categories', authorize: true, actions: { get: () => 2 } }
      ])
    ).toThrow(`Unable to route 'GET /book-categories' twice.`)
  })

  it('keeps path segments as written with `normalizePaths: false`', async () => {
    const api = setup(
      [
        defineController({
          path: 'bookCategories',
          authorize: true,
          actions: {
            'get': () => 'camel',
            'post :id/sendInvoice': ({ params }) => params
          }
        }),
        defineController({
          path: 'book-categories',
          authorize: true,
          actions: { get: () => 'kebab' }
        })
      ],
      { normalizePaths: false }
    )
    expect(await json(api, 'GET', '/api/bookCategories')).toBe('camel')
    expect(await json(api, 'GET', '/api/book-categories')).toBe('kebab')
    expect(
      await json(api, 'POST', '/api/bookCategories/5/sendInvoice')
    ).toEqual({ id: '5' })
    expect(
      (await request(api, 'POST', '/api/bookCategories/5/send-invoice')).status
    ).toBe(404)
  })

  it('throws for empty segments in the controller path', () => {
    for (const path of ['', '/fonts', 'fonts/', 'fonts//by-name']) {
      expect(() => setup([{ path, actions: { get: () => 'list' } }])).toThrow(
        `Invalid path: '${path}'.`
      )
    }
  })

  it('throws for `:id` in the controller path', () => {
    expect(() =>
      setup([
        {
          path: 'pages/:id/children',
          authorize: true,
          actions: { get: () => [] }
        }
      ])
    ).toThrow(
      "Invalid path: 'pages/:id/children'. `:id` belongs to the record actions."
    )
  })

  it('throws for two actions of the same method and path', () => {
    expect(() =>
      setup([
        { path: 'fonts', authorize: true, actions: { 'get :id': () => 1 } },
        { path: 'fonts', authorize: true, actions: { 'get :id': () => 2 } }
      ])
    ).toThrow(`Unable to route 'GET /fonts/:id' twice.`)
    expect(() =>
      setup([
        {
          path: 'fonts',
          authorize: true,
          actions: { 'get by/:name': () => 1 }
        },
        { path: 'fonts/by', authorize: true, actions: { 'get :key': () => 2 } }
      ])
    ).toThrow(`Unable to route 'GET /fonts/by/:key' twice.`)
    expect(() =>
      setup([
        {
          path: 'fonts',
          authorize: true,
          actions: { 'get files/:path{.+}': () => 1 }
        },
        {
          path: 'fonts/files',
          authorize: true,
          actions: { 'get :name{.+}': () => 2 }
        }
      ])
    ).toThrow(`Unable to route 'GET /fonts/files/:name{.+}' twice.`)
    expect(() =>
      setup([
        {
          path: 'fonts',
          authorize: true,
          actions: { 'get files/:path{.+}': () => 1 }
        },
        {
          path: 'fonts/files',
          authorize: true,
          actions: { 'get :name': () => 2 }
        }
      ])
    ).not.toThrow()
  })

  it('routes the controllers of a controller below its path', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        middleware: async (c, next) => {
          c.header('Outer', 'true')
          await next()
        },
        actions: { 'get :id': () => 'font' },
        controllers: [
          {
            path: ':fontId/cuts',
            authorize: true,
            actions: { 'get :id': ({ params }) => params },
            controllers: [
              {
                path: 'popular',
                authorize: true,
                actions: { get: () => 'popular' }
              }
            ]
          }
        ]
      }
    ])
    expect(await json(api, 'GET', '/api/fonts/1')).toBe('font')
    const { data, headers } = await request(api, 'GET', '/api/fonts/1/cuts/2')
    expect(data).toEqual({ fontId: '1', id: '2' })
    // They share nothing but the path:
    expect(headers.get('Outer')).toBeNull()
    expect(await json(api, 'GET', '/api/fonts/1/cuts/popular')).toBe('popular')
  })

  it('names the whole path of controllers without `authorize`', () => {
    expect(() =>
      setup([
        {
          path: 'fonts',
          authorize: true,
          controllers: [{ path: ':fontId/cuts', actions: { get: () => 1 } }]
        }
      ])
    ).toThrow(
      `Invalid actions without \`authorize\`: 'get' in 'fonts/:fontId/cuts'.`
    )
  })

  it('throws for invalid keys', () => {
    expect(() =>
      setup([
        { path: 'fonts', authorize: true, actions: { fetch: () => 1 } as never }
      ])
    ).toThrow(`Invalid action: 'fetch' in 'fonts'.`)
    for (const key of ['get /by', 'get by//name', 'get by/', 'get ']) {
      expect(() =>
        setup([{ path: 'fonts', authorize: true, actions: { [key]: () => 1 } }])
      ).toThrow(`Invalid action: '${key}' in 'fonts'.`)
    }
  })

  it('throws for actions without a handler in any layer', () => {
    expect(() =>
      setup([
        {
          path: 'fonts',
          authorize: true,
          mixins: [defineMixin({ actions: { get: true } })],
          actions: { get: { transacted: true } }
        }
      ])
    ).toThrow(`Invalid action without a handler: 'get' in 'fonts'.`)
  })

  it('leaves out the actions that are undefined', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: { 'get': () => 'fonts', 'get drafts': undefined }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts')).toBe('fonts')
    expect((await request(api, 'GET', '/api/fonts/drafts')).status).toBe(404)
  })
})

describe('composition', () => {
  it('wraps the first mixin, the next and the controller through `next`', async () => {
    const base = defineMixin({
      actions: {
        'get :id': ({ params: { id } }) => ({ id, from: ['base'] })
      }
    })
    const mixin = defineMixin({
      actions: {
        'get :id': async ({ next }) => {
          const row = (await next()) as { from: string[] }
          return { ...row, from: [...row.from, 'mixin'] }
        }
      }
    })
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        mixins: [base, mixin],
        actions: {
          'get :id': async ({ next }) => {
            const row = (await next()) as { from: string[] }
            return { ...row, from: [...row.from, 'controller'] }
          }
        }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts/3')).toEqual({
      id: '3',
      from: ['base', 'mixin', 'controller']
    })
  })

  it('gives each layer its own `next` and input', async () => {
    const base = defineMixin({
      actions: { post: ({ data }) => ({ beneath: data }) }
    })
    const mixin = defineMixin({
      actions: {
        post: async input => {
          input.data = { from: 'mixin' }
          return input.next()
        }
      }
    })
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        mixins: [base, mixin],
        actions: {
          post: async input => ({
            ...((await input.next()) as object),
            own: input.data
          })
        }
      }
    ])
    expect(await json(api, 'POST', '/api/fonts', { from: 'client' })).toEqual({
      beneath: { from: 'mixin' },
      own: { from: 'client' }
    })
  })

  it('resolves `next()` to undefined beneath the first handler', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          get: async ({ next }) => ({ beneath: typeof (await next()) })
        }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts')).toEqual({
      beneath: 'undefined'
    })
  })

  it('wraps the handlers of mixins in the order of the layers', async () => {
    const one = defineMixin({ actions: { 'get :id': () => ['one'] } })
    const two = defineMixin({
      actions: {
        'get :id': async ({ next }) => [
          ...((await next()) as string[]),
          'two'
        ]
      }
    })
    const api = setup([{ path: 'fonts', authorize: true, mixins: [one, two] }])
    expect(await json(api, 'GET', '/api/fonts/1')).toEqual(['one', 'two'])
  })

  it('lets a mixin wrap a mixin that it lists', async () => {
    const inner = defineMixin({ actions: { 'get :id': () => ['inner'] } })
    const wrap = (name: string, mixin: typeof inner) =>
      defineMixin({
        mixins: [mixin],
        actions: {
          'get :id': async ({ next }) => [
            ...((await next()) as string[]),
            name
          ]
        }
      })
    const middle = wrap('middle', inner)
    const outer = wrap('outer', middle)
    const api = setup([{ path: 'fonts', authorize: true, mixins: [outer] }])
    expect(await json(api, 'GET', '/api/fonts/1')).toEqual([
      'inner',
      'middle',
      'outer'
    ])
    // `outer` lists `inner` through `middle`.
    const direct = setup([
      { path: 'fonts', authorize: true, mixins: [inner, middle, outer] }
    ])
    expect(await json(direct, 'GET', '/api/fonts/1')).toEqual([
      'inner',
      'middle',
      'outer'
    ])
  })

  it('takes settings from the last action, else the last layer', async () => {
    const { transact, log } = createTransaction()
    const base = defineMixin({
      authorize: 'editor',
      actions: {
        get: { authorize: 'editor', handler: () => 'list' },
        post: () => 'created'
      }
    })
    const mixin = defineMixin({ authorize: 'editor', transacted: false })
    const define = (def: Partial<ControllerDefinition>) =>
      setup([{ path: 'fonts', mixins: [base, mixin], ...def }], {
        user: editor,
        transact
      })
    const api = define({
      authorize: 'admin',
      actions: { get: true, post: true }
    })
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(200)
    expect((await request(api, 'POST', '/api/fonts')).status).toBe(403)
    const action = define({
      actions: { get: { authorize: 'admin' }, post: true }
    })
    expect((await request(action, 'GET', '/api/fonts')).status).toBe(403)
    expect((await request(action, 'POST', '/api/fonts')).status).toBe(200)
    expect(log).toEqual([])
  })

  it('runs the middleware of the API, the layers and the action in order', async () => {
    const order: string[] = []
    const middleware =
      (name: string): Middleware =>
      async (_c, next) => {
        order.push(`${name} in`)
        await next()
        order.push(`${name} out`)
      }
    const base = defineMixin({ middleware: middleware('base') })
    const mixin = defineMixin({ middleware: middleware('mixin') })
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          mixins: [base, mixin],
          middleware: middleware('controller'),
          actions: {
            get: {
              middleware: [middleware('action')],
              handler: () => {
                order.push('handler')
                return []
              }
            }
          }
        }
      ],
      {
        middleware: [middleware('api')],
        getUser: async () => {
          order.push('user')
          return admin
        }
      }
    )
    await request(api, 'GET', '/api/fonts')
    expect(order).toEqual([
      'api in',
      'user',
      'base in',
      'mixin in',
      'controller in',
      'action in',
      'handler',
      'action out',
      'controller out',
      'mixin out',
      'base out',
      'api out'
    ])
  })

  it('lets middleware replace the response', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        middleware: async c => c.json('cached'),
        actions: { get: () => 'fresh' }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts')).toBe('cached')
  })

  it('runs the middleware of the API before `connect` and `getUser`', async () => {
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            get: ({ database, user, session }) => [database, user?.id, session]
          }
        }
      ],
      {
        middleware: async (c, next) => {
          c.set('session', 'em')
          await next()
        },
        connect: c => `db ${c.var.session}`,
        getUser: async c => ({ id: String(c.var.session), roles: [] })
      }
    )
    expect(await json(api, 'GET', '/api/fonts')).toEqual([
      'db em', 'em', 'em'
    ])
  })

  it('shares `c.var.data` between middleware and the handler', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        middleware: async (c, next) => {
          c.var.data.checked = true
          await next()
        },
        actions: { post: ({ data }) => data }
      }
    ])
    expect(await json(api, 'POST', '/api/fonts', { name: 'A' })).toEqual({
      name: 'A',
      checked: true
    })
  })
})

describe('context', () => {
  // Call `run` with the context of a handler, and answer with what it returns:
  const call = async (
    run: (context: HandlerContext, c: DitoContext) => unknown,
    headers?: Record<string, string>
  ) => {
    let c: DitoContext
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          middleware: async (context, next) => {
            c = context
            await next()
          },
          actions: { 'post :id': context => run(context, c) }
        }
      ],
      {
        middleware: async (c, next) => {
          c.set('session', 's')
          await next()
        }
      }
    )
    return request(
      api,
      'POST',
      '/api/fonts/4?size=12',
      { name: 'A' },
      {
        headers: { 'Content-Type': 'application/json', ...headers }
      }
    )
  }

  it(`is Hono's context, with the variables and fields as members`, async () => {
    const { data } = await call(context => {
      const { user, action, session, data, params, query, req, env } = context
      return {
        isContext: context instanceof Context,
        user,
        action,
        session,
        data,
        params,
        query,
        path: req.path,
        env: env ?? null
      }
    })
    expect(data).toEqual({
      isContext: true,
      user: admin,
      action: 'post :id',
      session: 's',
      data: { name: 'A' },
      params: { id: '4' },
      query: { size: '12' },
      path: '/api/fonts/4',
      env: null
    })
  })

  it(`runs Hono's members when they are destructured`, async () => {
    const response = await call(({ header, status, json }) => {
      header('X-Font', 'A')
      status(201)
      return json({ name: 'A' })
    })
    expect(response.status).toBe(201)
    expect(response.headers.get('X-Font')).toBe('A')
    expect(response.data).toEqual({ name: 'A' })
  })

  it(`goes to the functions that take Hono's context`, async () => {
    const response = await call(
      context => {
        setCookie(context, 'seen', 'yes')
        return { cookie: getCookie(context, 'theme') }
      },
      { Cookie: 'theme=dark' }
    )
    expect(response.data).toEqual({ cookie: 'dark' })
    expect(response.headers.get('Set-Cookie')).toBe('seen=yes; Path=/')
  })

  it('reads the variables as they are', async () => {
    const { data } = await call((context, c) => {
      c.set('session', 'later')
      return context.session
    })
    expect(data).toBe('later')
  })

  it('keeps what a handler sets, without changing the variables', async () => {
    const { data } = await call((context, c) => {
      context.data = { name: 'B' }
      context.session = 'own'
      return [context.data, c.var.data, context.session, c.var.session]
    })
    expect(data).toEqual([{ name: 'B' }, { name: 'A' }, 'own', 's'])
  })

  it(`sets Hono's members on Hono's context`, async () => {
    const results: boolean[] = []
    await call((context, c) => {
      const response = new Response('set')
      context.res = response
      results.push(c.res === response, context.res === response)
    })
    expect(results).toEqual([true, true])
  })

  it(`reads Hono's members before variables of their name`, async () => {
    const { data } = await call((context, c) => {
      c.set('status' as never, 'variable' as never)
      return typeof context.status
    })
    expect(data).toBe('function')
  })

  it('tells which members it has', async () => {
    const { data } = await call(context => [
      'query' in context,
      'session' in context,
      'json' in context,
      'missing' in context,
      String(context)
    ])
    expect(data).toEqual([true, true, true, false, '[object Object]'])
  })

  it('lists and spreads its fields and variables', async () => {
    const { data } = await call(context => {
      const { next, onError, logger, ...copy } = { ...context }
      return {
        keys: Object.keys(context),
        copy,
        hasOwn: [
          Object.hasOwn(context, 'query'),
          Object.hasOwn(context, 'session'),
          Object.hasOwn(context, 'missing')
        ]
      }
    })
    expect(data).toEqual({
      keys: [
        'params', 'query', 'next', 'action', 'session', 'onError', 'user',
        'data'
      ],
      copy: {
        params: { id: '4' },
        query: { size: '12' },
        action: 'post :id',
        session: 's',
        user: admin,
        data: { name: 'A' }
      },
      hasOwn: [true, true, false]
    })
  })
})

describe('settings of mixins', () => {
  const open = defineMixin({
    authorize: true,
    transacted: false,
    actions: { 'post shared': () => 'mixin', 'post own': () => 'mixin' }
  })

  it('keeps them off the actions of the host', () => {
    expect(() =>
      setup([
        {
          path: 'fonts',
          mixins: [open],
          actions: { 'post other': () => 'host' }
        }
      ])
    ).toThrow(`Invalid actions without \`authorize\`: 'post other' in 'fonts'.`)
  })

  it('applies them to an action that the host adds to', async () => {
    const api = setup([
      {
        path: 'fonts',
        mixins: [open],
        actions: { 'post shared': ({ next }) => next() }
      }
    ])
    expect(await json(api, 'POST', '/api/fonts/shared')).toBe('mixin')
  })

  it('lets the controller override them', async () => {
    const api = setup([
      { path: 'fonts', authorize: ['editor'], mixins: [open] }
    ])
    expect((await request(api, 'POST', '/api/fonts/own')).status).toBe(403)
  })

  it('applies a mixin without actions to all actions', async () => {
    const api = setup([
      {
        path: 'fonts',
        mixins: [defineMixin({ authorize: ['editor'] }), open],
        actions: { 'get other': () => 'host' }
      }
    ])
    expect((await request(api, 'GET', '/api/fonts/other')).status).toBe(403)
  })
})

describe('authorize', () => {
  it('grants access only when a function returns `true`', async () => {
    const authorize = (() => 'yes') as never
    const api = setup([
      { path: 'fonts', authorize, actions: { get: () => 'ok' } }
    ])
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(403)
  })

  const controller = (def: Partial<ControllerDefinition> = {}) =>
    defineController({
      path: 'fonts',
      authorize: ['admin'],
      actions: { get: () => [] },
      ...def
    })

  it('answers 401 to the pages of other users', async () => {
    const handler = vi.fn(() => 'ok')
    const create = (user: User | null) =>
      setup(
        [
          defineController({
            path: 'fonts',
            actions: { get: { authorize: true, handler } }
          })
        ],
        { user }
      )
    const get = async (user: User | null, headers?: Record<string, string>) =>
      (await create(user).request('/api/fonts', { headers })).status
    expect(await get(editor, { 'Dito-User': '1' })).toBe(401)
    expect(handler).not.toHaveBeenCalled()
    expect(await get(editor, { 'Dito-User': '2' })).toBe(200)
    expect(await get(editor)).toBe(200)
    // Without a user, the action decides, as for expired sessions:
    expect(await get(null, { 'Dito-User': '1' })).toBe(200)
    const user = { id: 'ä/1', roles: [] }
    expect(await get(user, { 'Dito-User': '%C3%A4%2F1' })).toBe(200)
  })

  it('answers 401 without a user and 403 without a role', async () => {
    const anonymous = setup([controller()], { user: null })
    const response = await request(anonymous, 'GET', '/api/fonts')
    expect(response.status).toBe(401)
    expect(response.data).toEqual({
      message: 'Unauthorized',
      status: 401
    })
    const api = setup([controller()], { user: editor })
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(403)
  })

  it('grants access with any of the roles', async () => {
    const api = setup([controller({ authorize: ['admin', 'editor'] })], {
      user: editor
    })
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(200)
  })

  it('grants access with any role or function of a list', async () => {
    const calls: unknown[] = []
    const isOwner = ({ user }: RequestContext) => {
      calls.push(user?.id)
      return user?.id === 3
    }
    const fonts = controller({ authorize: ['admin', isOwner, () => false] })
    const get = (user: User | null) =>
      request(setup([fonts], { user }), 'GET', '/api/fonts')
    // The functions only run if no role matches:
    expect((await get(admin)).status).toBe(200)
    expect(calls).toEqual([])
    expect((await get({ id: 3 })).status).toBe(200)
    expect((await get(editor)).status).toBe(403)
    expect((await get(null)).status).toBe(401)
    expect(calls).toEqual([3, 2, undefined])
  })

  it('lets nobody in with `false`, on a routed action', async () => {
    const fonts = controller({
      actions: { get: { authorize: false, handler: () => [] } }
    })
    const get = (user: User | null) =>
      request(setup([fonts], { user }), 'GET', '/api/fonts')
    expect((await get(admin)).status).toBe(403)
    expect((await get(null)).status).toBe(401)
  })

  it('calls a function with the context', async () => {
    const api = setup(
      [controller({ authorize: ({ req }) => req.header('X-Key') === 'yes' })],
      { user: null }
    )
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(401)
    const response = await request(api, 'GET', '/api/fonts', undefined, {
      headers: { 'X-Key': 'yes' }
    })
    expect(response.status).toBe(200)
  })

  it('gives a function the variables of the request', async () => {
    const api = setup(
      [controller({ authorize: ({ session }) => session === 'open' })],
      {
        middleware: async (c, next) => {
          c.set('session', 'open')
          await next()
        }
      }
    )
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(200)
  })

  it('checks the owner of the record with a function', async () => {
    const api = setup(
      [
        controller({
          authorize: ({ params, user }) => (
            !!user?.roles?.includes('admin') ||
            params.id === String(user?.id)
          ),
          actions: { 'get :id': () => 'row' }
        })
      ],
      { user: editor }
    )
    expect((await request(api, 'GET', '/api/fonts/2')).status).toBe(200)
    expect((await request(api, 'GET', '/api/fonts/3')).status).toBe(403)
  })

  it('lets an action override the controller', async () => {
    const api = setup(
      [
        controller({
          actions: {
            'get': () => [],
            'get public': { authorize: () => true, handler: () => [] }
          }
        })
      ],
      { user: null }
    )
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(401)
    expect((await request(api, 'GET', '/api/fonts/public')).status).toBe(200)
  })

  it('takes `authorize` from the last layer', async () => {
    const mixin = defineMixin({ authorize: ['admin'] })
    const api = setup(
      [controller({ authorize: ['editor'], mixins: [mixin] })],
      { user: editor }
    )
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(200)
  })

  it('lets anyone in with `true`', async () => {
    const api = setup(
      [controller({ authorize: true, actions: { post: () => 'ok' } })],
      { user: null }
    )
    expect((await request(api, 'POST', '/api/fonts')).status).toBe(200)
  })

  it('names each action without `authorize` at any level', () => {
    const base = defineMixin({ actions: { 'delete :id': () => null } })
    expect(() =>
      setup([
        {
          path: 'fonts',
          mixins: [base],
          actions: { 'get': () => [], 'delete :id': true }
        },
        { path: 'tags', actions: { 'get :id': () => null } }
      ])
    ).toThrow(
      `Invalid actions without \`authorize\`: 'delete :id' in 'fonts', ` +
      `'get' in 'fonts', 'get :id' in 'tags'.`
    )
  })

  it('checks a write that a mixin sets with an object', () => {
    const base = defineMixin({ actions: { post: () => 'ok' } })
    const mixin = defineMixin({ actions: { post: { transacted: false } } })
    expect(() =>
      setup([{ path: 'fonts', mixins: [base, mixin], actions: { post: true } }])
    ).toThrow(`Invalid actions without \`authorize\`: 'post' in 'fonts'.`)
    const authorized = defineMixin({ ...base, authorize: 'admin' })
    expect(() =>
      setup([
        { path: 'fonts', mixins: [authorized, mixin], actions: { post: true } }
      ])
    ).not.toThrow()
  })

  it('needs `getUser` for roles', () => {
    const isOpen = () => true
    const fonts = (authorize: Authorize): ControllerDefinition => ({
      path: 'fonts',
      authorize,
      actions: { get: () => [] }
    })
    for (const authorize of ['admin', ['admin', 'editor'], ['admin', isOpen]]) {
      expect(() => setup([fonts(authorize)], { users: undefined })).toThrow(
        `Unable to check the roles of 'get' in 'fonts' without \`users\`.`
      )
    }
    for (const authorize of [({ user }: RequestContext) => !user, [isOpen]]) {
      expect(() =>
        setup([fonts(authorize)], { users: undefined })
      ).not.toThrow()
    }
  })
})

describe('validation', () => {
  it('validates the query and the data', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'patch :id': defineAction({
            query: z.object({ draft: z.enum(['yes', 'no']) }),
            data: z.object({
              sets: z.array(z.object({ name: z.string() }))
            }),
            handler: ({ query, data, req }) => {
              expectTypeOf(query).toEqualTypeOf<{ draft: 'yes' | 'no' }>()
              expectTypeOf(data.sets).toEqualTypeOf<{ name: string }[]>()
              expectTypeOf(req.valid('query')).toEqualTypeOf<{
                draft: 'yes' | 'no'
              }>()
              expect(req.valid('json')).toBe(data)
              return {
                draft: query.draft,
                names: data.sets.map(set => set.name)
              }
            }
          })
        }
      }
    ])
    expect(
      await json(api, 'PATCH', '/api/fonts/1?draft=yes', {
        sets: [{ name: 'Regular' }]
      })
    ).toEqual({ draft: 'yes', names: ['Regular'] })

    const query = await request(api, 'PATCH', '/api/fonts/1?draft=maybe', {
      sets: []
    })
    expect(query.status).toBe(400)
    expect(query.data).toEqual({
      type: 'ParameterValidation',
      message: 'The query is not valid.',
      status: 400,
      errors: {
        draft: [{ message: expect.any(String), keyword: 'invalid_value' }]
      }
    })

    const body = await request(api, 'PATCH', '/api/fonts/1?draft=no', {
      sets: [{ name: 'Regular' }, { name: 8 }]
    })
    expect(body.status).toBe(400)
    expect(body.headers.get('Content-Type')).toBe('application/json')
    expect(body.data).toEqual({
      type: 'BodyValidation',
      message: 'The body is not valid.',
      status: 400,
      errors: {
        'sets/1/name': [
          { message: expect.any(String), keyword: 'invalid_type' }
        ]
      }
    })
  })

  it('handles destructured input', async () => {
    const subscribed: string[] = []
    const api = setup([
      {
        path: 'newsletter',
        authorize: true,
        actions: {
          'get subscribe': defineAction({
            query: z.object({ emailAddress: z.email() }),
            handler: ({ query: { emailAddress } }) => {
              subscribed.push(emailAddress)
              return { emailAddress }
            }
          })
        }
      }
    ])
    expect(
      await json(api, 'GET', '/api/newsletter/subscribe?emailAddress=a%40b.ch')
    ).toEqual({ emailAddress: 'a@b.ch' })
    expect(subscribed).toEqual(['a@b.ch'])
  })

  it('passes arrays of repeated parameters to the query schema', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'get': defineAction({
            query: z.object({
              tag: z.array(z.string()),
              page: z.string().optional()
            }),
            handler: ({ query }) => query
          }),
          'get plain': ({ query }) => query,
          'get ids': defineAction({
            query: z.object({ id: z.array(z.number().int()) }),
            handler: ({ query }) => query
          })
        }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts?tag=a&tag=b&page=2')).toEqual({
      tag: ['a', 'b'],
      page: '2'
    })
    expect(await json(api, 'GET', '/api/fonts/ids?id=1&id=2')).toEqual({
      id: [1, 2]
    })
    expect(await json(api, 'GET', '/api/fonts/ids?id=1')).toEqual({ id: [1] })
    expect(await json(api, 'GET', '/api/fonts/plain?tag=a&tag=b')).toEqual({
      tag: 'a'
    })
  })

  it('creates validation errors keyed by path', () => {
    const issues = [
      { message: 'is taken', path: ['sets', 8, 'name'] },
      { message: 'is empty', path: [], code: 'too_small' }
    ]
    expect(createValidationError(issues).toJSON()).toEqual({
      type: 'ModelValidation',
      message: 'The data is not valid.',
      status: 400,
      errors: {
        'sets/8/name': [{ message: 'is taken' }],
        '': [{ message: 'is empty', keyword: 'too_small' }]
      }
    })
    const cause = new Error('Taken')
    const conflict = createValidationError(issues.slice(0, 1), {
      message: 'The name is taken.',
      type: 'NameValidation',
      status: 409,
      cause
    })
    expect(conflict.cause).toBe(cause)
    expect(conflict.toJSON()).toEqual({
      type: 'NameValidation',
      message: 'The name is taken.',
      status: 409,
      errors: { 'sets/8/name': [{ message: 'is taken' }] }
    })
  })

  it('keeps validation errors keyed by Object.prototype property names', async () => {
    const api = setup([
      {
        path: 'counts',
        authorize: true,
        actions: {
          post: defineAction({
            data: z.record(z.string(), z.number()),
            handler: ({ data }) => data
          })
        }
      }
    ])
    for (const key of ['toString', 'constructor']) {
      const response = await request(api, 'POST', '/api/counts', undefined, {
        headers: { 'Content-Type': 'application/json' },
        body: `{"${key}":"bad"}`
      })
      expect(response.status).toBe(400)
      expect(response.data.type).toBe('BodyValidation')
      expect(Object.hasOwn(response.data.errors, key)).toBe(true)
    }
    const protoError = createValidationError([
      { message: 'is invalid', path: ['__proto__'] },
      { message: 'is invalid', path: ['toString'] }
    ]).toJSON()
    expect(Object.hasOwn(protoError.errors!, '__proto__')).toBe(true)
    expect(Object.hasOwn(protoError.errors!, 'toString')).toBe(true)
  })

  it('parses the JSON body of writes', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'post': ({ data }) => ({ data }),
          'get': ({ data }) => ({ data: data ?? null }),
          'patch :id': ({ data }) => ({ data })
        }
      }
    ])
    expect(await json(api, 'POST', '/api/fonts', { name: 'A' })).toEqual({
      data: { name: 'A' }
    })
    const merge = await request(api, 'PATCH', '/api/fonts/1', undefined, {
      body: '{"name":"B"}',
      headers: { 'Content-Type': 'application/merge-patch+json' }
    })
    expect(merge.data).toEqual({ data: { name: 'B' } })
    expect(await json(api, 'POST', '/api/fonts')).toEqual({ data: {} })
    expect(await json(api, 'GET', '/api/fonts')).toEqual({ data: null })
  })

  it('reads no JSON from a body without a type', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: { post: ({ data }) => ({ data }) }
      }
    ])
    const { data } = await request(api, 'POST', '/api/fonts', undefined, {
      body: new Blob(['{"name":"A"}'])
    })
    expect(data).toEqual({ data: {} })
  })

  it('keeps `query` and `params` from the variables of the app', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        middleware: async (c, next) => {
          c.set('query' as never, 'set' as never)
          c.set('params' as never, 'set' as never)
          await next()
        },
        actions: { 'get :id': ({ query, params }) => ({ query, params }) }
      }
    ])
    expect(await json(api, 'GET', '/api/fonts/1?a=b')).toEqual({
      query: { a: 'b' },
      params: { id: '1' }
    })
  })

  it('answers 400 for invalid JSON, after the authorization', async () => {
    const controller: ControllerDefinition = {
      path: 'fonts',
      authorize: ['admin'],
      actions: { post: () => 'ok' }
    }
    const init = {
      body: '{"name":',
      headers: { 'Content-Type': 'application/json' }
    }
    const api = setup([controller])
    const invalid = await request(api, 'POST', '/api/fonts', undefined, init)
    expect(invalid.status).toBe(400)
    expect(invalid.data).toEqual({
      message: 'The body is invalid JSON.',
      status: 400
    })
    const anonymous = setup([controller], { user: null })
    expect(
      (await request(anonymous, 'POST', '/api/fonts', undefined, init)).status
    ).toBe(401)
  })

  it('leaves other bodies unread for the handler', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'post upload': async ({ data, req }) => {
            const form = await req.formData()
            return { data: data ?? null, name: form.get('name') }
          },
          'post raw': async ({ data, req }) => {
            const bytes = new Uint8Array(await req.arrayBuffer())
            return { data: data ?? null, bytes: [...bytes] }
          }
        }
      }
    ])
    const form = new FormData()
    form.set('name', 'Regular')
    const upload = await request(api, 'POST', '/api/fonts/upload', undefined, {
      body: form
    })
    expect(upload.data).toEqual({ data: null, name: 'Regular' })
    const raw = await request(api, 'POST', '/api/fonts/raw', undefined, {
      body: new Uint8Array([1, 2, 3]),
      headers: { 'Content-Type': 'application/octet-stream' }
    })
    expect(raw.data).toEqual({ data: null, bytes: [1, 2, 3] })
  })

  it('sets the validated body with a schema', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          post: defineAction({
            data: z.object({ name: z.string().trim() }),
            handler: ({ data }) => ({ data })
          })
        }
      }
    ])
    expect(
      await json(api, 'POST', '/api/fonts', { name: ' A ', other: 1 })
    ).toEqual({ data: { name: 'A' } })
  })

  it('reads empty and invalid JSON the same with a schema', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          post: defineAction({
            data: z.object({ name: z.string().optional() }),
            handler: ({ data, req }) => ({ data, valid: req.valid('json') })
          })
        }
      }
    ])
    const post = (body: string) =>
      request(api, 'POST', '/api/fonts', undefined, {
        body,
        headers: { 'Content-Type': 'application/json' }
      })
    expect((await post('')).data).toEqual({ data: {}, valid: {} })
    expect((await post('{"name":')).data).toEqual({
      message: 'The body is invalid JSON.',
      status: 400
    })
  })

  it('reads the type of JSON in any case', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: { post: ({ data }) => ({ data }) }
      }
    ])
    const { data } = await request(api, 'POST', '/api/fonts', undefined, {
      body: '{"name":"A"}',
      headers: { 'Content-Type': 'Application/JSON' }
    })
    expect(data).toEqual({ data: { name: 'A' } })
  })

  it('validates no body without a schema', async () => {
    const api = setup([
      { path: 'fonts', authorize: true, actions: { 'patch :id': () => 'ok' } }
    ])
    expect((await request(api, 'PATCH', '/api/fonts/1', [1])).status).toBe(200)
  })
})

describe('query values', () => {
  // Answers the parsed query, with dates as their ISO strings.
  const setupQuery = (query: z.ZodType) =>
    setup([
      {
        path: 'fonts',
        authorize: true,
        actions: { get: defineAction({ query, handler: ({ query }) => query }) }
      }
    ])

  const get = async (api: Hono, search: string) => {
    const { status, data } = await request(api, 'GET', `/api/fonts?${search}`)
    return status === 200 ? data : { status, errors: data.errors }
  }

  it('converts numbers and integers, but not empty strings', async () => {
    const api = setupQuery(
      z.object({ size: z.number().optional(), page: z.number().int() })
    )
    expect(await get(api, 'size=1.5&page=2')).toEqual({ size: 1.5, page: 2 })
    expect(await get(api, 'page=1.5')).toMatchObject({ status: 400 })
    expect(await get(api, 'page=')).toMatchObject({
      status: 400,
      errors: { page: [{ keyword: 'invalid_type' }] }
    })
    expect(await get(api, 'page=abc')).toMatchObject({
      status: 400,
      errors: {
        page: [{ message: expect.stringContaining('received string') }]
      }
    })
  })

  it('converts booleans, and rejects other values', async () => {
    const api = setupQuery(z.object({ draft: z.boolean() }))
    expect(await get(api, 'draft=true')).toEqual({ draft: true })
    expect(await get(api, 'draft=1')).toEqual({ draft: true })
    expect(await get(api, 'draft=false')).toEqual({ draft: false })
    expect(await get(api, 'draft=0')).toEqual({ draft: false })
    expect(await get(api, 'draft=yes')).toMatchObject({ status: 400 })
  })

  it('converts dates, and rejects invalid ones', async () => {
    const api = setupQuery(
      z.object({ since: z.date().transform(date => date.toISOString()) })
    )
    expect(await get(api, 'since=2026-10-30T12:00:00Z')).toEqual({
      since: '2026-10-30T12:00:00.000Z'
    })
    expect(await get(api, 'since=never')).toMatchObject({ status: 400 })
  })

  it('makes arrays of single and repeated values', async () => {
    const api = setupQuery(
      z.object({ id: z.array(z.number().int()).max(2).optional() })
    )
    expect(await get(api, 'id=1')).toEqual({ id: [1] })
    expect(await get(api, 'id=1&id=2')).toEqual({ id: [1, 2] })
    expect(await get(api, 'id=1&id=2&id=3')).toMatchObject({ status: 400 })
    expect(await get(api, '')).toEqual({})
  })

  it('rejects repeated values of single values at their key', async () => {
    const api = setupQuery(z.object({ page: z.number().int() }))
    expect(await get(api, 'page=1&page=2')).toMatchObject({
      status: 400,
      errors: { page: [{ keyword: 'invalid_type' }] }
    })
  })

  it('looks through optional, nullable and default values', async () => {
    const api = setupQuery(
      z.object({
        page: z.number().int().default(1),
        size: z.number().nullable().optional(),
        draft: z.boolean().default(false),
        id: z.array(z.number().int()).nullable().optional()
      })
    )
    expect(await get(api, '')).toEqual({ page: 1, draft: false })
    expect(await get(api, 'page=3&size=2&draft=1&id=1&id=2')).toEqual({
      page: 3,
      size: 2,
      draft: true,
      id: [1, 2]
    })
  })

  it('converts schemas with an id of the registry', async () => {
    const id = z.number().int().meta({ id: 'QueryId' })
    const api = setupQuery(z.object({ page: id, id: z.array(id).optional() }))
    expect(await get(api, 'page=2&id=1&id=3')).toEqual({ page: 2, id: [1, 3] })
  })

  it('leaves the strings of unions as they are', async () => {
    const api = setupQuery(
      z.object({
        value: z.union([z.number(), z.string()]),
        names: z.union([z.array(z.string()), z.string()]).optional()
      })
    )
    expect(await get(api, 'value=12')).toEqual({ value: '12' })
    expect(await get(api, 'value=12&names=1')).toEqual({
      value: '12',
      names: '1'
    })
    expect(await get(api, 'value=12&names=1&names=2')).toEqual({
      value: '12',
      names: ['1', '2']
    })
  })

  it('leaves the strings of schemas without a JSON Schema', async () => {
    const api = setupQuery(
      z.object({ code: z.custom<string>(value => /^\d+$/.test(`${value}`)) })
    )
    expect(await get(api, 'code=12')).toEqual({ code: '12' })
    expect(await get(api, 'code=abc')).toMatchObject({ status: 400 })
  })

  it('leaves the strings of keys that the schema leaves open', async () => {
    const api = setupQuery(z.looseObject({ page: z.number().int() }))
    expect(await get(api, 'page=2&order=name&tag=a&tag=b')).toEqual({
      page: 2,
      order: 'name',
      tag: ['a', 'b']
    })
  })
})

describe('transactions', () => {
  it('runs writes in a transaction, but not reads', async () => {
    const { transact, log } = createTransaction()
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          middleware: async (c, next) => {
            log.push(`middleware ${c.var.database ?? 'none'}`)
            await next()
          },
          actions: {
            'get': ({ database }) => database ?? null,
            'post': ({ database }) => database,
            'get fresh': {
              transacted: true,
              handler: ({ database }) => database
            },
            'post log': { transacted: false, handler: () => null }
          }
        }
      ],
      { transact }
    )
    expect(await json(api, 'GET', '/api/fonts')).toBe(null)
    expect(log).toEqual(['middleware none'])
    log.length = 0
    expect(await json(api, 'POST', '/api/fonts')).toBe('trx')
    expect(log).toEqual(['begin', 'middleware trx', 'commit'])
    log.length = 0
    expect(await json(api, 'GET', '/api/fonts/fresh')).toBe('trx')
    expect(log).toEqual(['begin', 'middleware trx', 'commit'])
    log.length = 0
    await request(api, 'POST', '/api/fonts/log')
    expect(log).toEqual(['middleware none'])
  })

  it('needs the `transact` of the adapter for `transacted: true`', () => {
    const fonts = (transacted: boolean): ControllerDefinition => ({
      path: 'fonts',
      authorize: true,
      actions: { get: { transacted, handler: () => [] }, post: () => null }
    })
    expect(() => setup([fonts(true)])).toThrow(
      `Unable to run 'get' in 'fonts' in a transaction: the adapter has no ` +
      '`transact`.'
    )
    expect(() => setup([fonts(false)])).not.toThrow()
  })

  it('takes `transacted` from the action, else the last layer', async () => {
    const { transact, log } = createTransaction()
    const mixin = defineMixin({ transacted: false })
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          transacted: true,
          actions: { get: ({ database }) => database }
        },
        {
          path: 'files',
          authorize: true,
          mixins: [mixin],
          actions: {
            'post': () => null,
            'post import': {
              transacted: true,
              handler: ({ database }) => database
            }
          }
        }
      ],
      { transact }
    )
    expect(await json(api, 'GET', '/api/fonts')).toBe('trx')
    expect(log).toEqual(['begin', 'commit'])
    log.length = 0
    await request(api, 'POST', '/api/files')
    expect(log).toEqual([])
    expect(await json(api, 'POST', '/api/files/import')).toBe('trx')
    expect(log).toEqual(['begin', 'commit'])
  })

  it('rolls back when the handler throws', async () => {
    const { transact, log } = createTransaction()
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          // Middleware sees the error of what it wraps in `c.error`.
          middleware: async (c, next) => {
            await next()
            log.push(`middleware ${c.error?.message}`)
          },
          actions: {
            post: () => {
              throw new RangeError('Too wide')
            }
          }
        }
      ],
      { transact }
    )
    const response = await request(api, 'POST', '/api/fonts')
    expect(log).toEqual(['begin', 'middleware Too wide', 'rollback'])
    expect(response.status).toBe(422)
    expect(response.data).toEqual({
      type: 'OutOfRange',
      message: 'Too wide',
      status: 422
    })
  })

  it('rolls back when the chain throws after the handler', async () => {
    const { transact, log } = createTransaction()
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          middleware: async (_c, next) => {
            await next()
            log.push('middleware throws')
            throw new HttpError(409, 'Stale')
          },
          actions: {
            post: () => {
              log.push('handler')
              return {}
            }
          }
        }
      ],
      { transact }
    )
    const response = await request(api, 'POST', '/api/fonts')
    expect(log).toEqual(['begin', 'handler', 'middleware throws', 'rollback'])
    expect(response.status).toBe(409)
  })

  it('answers the errors of the transaction itself', async () => {
    const transact: Transact = async (_c, fn) => {
      await fn()
      throw new RangeError('Commit failed')
    }
    const api = setup(
      [{ path: 'fonts', authorize: true, actions: { post: () => ({}) } }],
      { transact }
    )
    const response = await request(api, 'POST', '/api/fonts')
    expect(response.status).toBe(422)
    expect(response.data.message).toBe('Commit failed')
  })

  it('sets `database` from `connect`, which the transaction swaps', async () => {
    const log: string[] = []
    const transact: Transact = async (c, fn) => {
      const { database } = c.var
      c.set('database', `trx of ${database}`)
      try {
        return await fn()
      } finally {
        c.set('database', database)
        log.push(`after ${c.var.database}`)
      }
    }
    const connect = vi.fn((c: DitoContext) => `db ${c.req.method}`)
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            get: ({ database }) => database,
            post: ({ database }) => database
          }
        }
      ],
      { transact, connect }
    )
    expect(await json(api, 'GET', '/api/fonts')).toBe('db GET')
    expect(await json(api, 'POST', '/api/fonts')).toBe('trx of db POST')
    expect(log).toEqual(['after db POST'])
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('keeps `database` in a transaction that does not set it', async () => {
    const transact: Transact = (_c, fn) => fn()
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: { post: ({ database }) => database }
        }
      ],
      { transact, connect: () => 'db' }
    )
    expect(await json(api, 'POST', '/api/fonts')).toBe('db')
  })
})

describe('afterCommit()', () => {
  it('runs callbacks at once that work outliving the request adds', async () => {
    const log: string[] = []
    let later: Promise<void> | undefined
    const api = setup([
      {
        path: 'posts',
        authorize: true,
        actions: {
          post: () => {
            later = new Promise(resolve => setTimeout(resolve, 10)).then(() =>
              afterCommit(() => log.push('later'))
            )
            return {}
          }
        }
      }
    ])
    expect((await request(api, 'POST', '/api/posts')).status).toBe(200)
    await later
    expect(log).toEqual(['later'])
  })

  it('runs the callbacks in order after the commit, before the response', async () => {
    const { transact, log } = createTransaction()
    const api = setup(
      [
        {
          path: 'posts',
          authorize: true,
          actions: {
            post: async () => {
              await afterCommit(() => log.push('first'))
              await afterCommit(async () => log.push('second'))
              log.push('handler')
              return {}
            }
          }
        }
      ],
      { transact }
    )
    expect((await request(api, 'POST', '/api/posts')).status).toBe(200)
    expect(log).toEqual(['begin', 'handler', 'commit', 'first', 'second'])
  })

  it('drops the callbacks when the transaction rolls back', async () => {
    const { transact, log } = createTransaction()
    const failedCommit: Transact = async (_c, fn) => {
      await fn()
      throw new RangeError('Commit failed')
    }
    const posts: ControllerDefinition = {
      path: 'posts',
      authorize: true,
      actions: {
        'post': () => {
          afterCommit(() => log.push('callback'))
          throw new HttpError(409)
        },
        'post draft': () => {
          afterCommit(() => log.push('callback'))
          return {}
        }
      }
    }
    const api = setup([posts], { transact })
    expect((await request(api, 'POST', '/api/posts')).status).toBe(409)
    expect(log).toEqual(['begin', 'rollback'])
    const failing = setup([posts], { transact: failedCommit })
    expect((await request(failing, 'POST', '/api/posts/draft')).status).toBe(
      422
    )
    expect(log).toEqual(['begin', 'rollback'])
  })

  it('runs the callbacks after the handler without a transaction', async () => {
    const log: string[] = []
    const api = setup([
      {
        path: 'posts',
        authorize: true,
        actions: {
          'get': () => {
            afterCommit(() => log.push('callback'))
            log.push('handler')
            return []
          },
          'get missing': () => {
            afterCommit(() => log.push('dropped'))
            throw new HttpError(404)
          }
        }
      }
    ])
    await request(api, 'GET', '/api/posts')
    await request(api, 'GET', '/api/posts/missing')
    expect(log).toEqual(['handler', 'callback'])
  })

  it('reports a failing callback and still responds', async () => {
    const errors: unknown[] = []
    const log: string[] = []
    const api = setup(
      [
        {
          path: 'posts',
          authorize: true,
          actions: {
            post: () => {
              afterCommit(() => {
                throw new Error('Unable to notify')
              })
              afterCommit(() => log.push('next'))
              return { id: 1 }
            }
          }
        }
      ],
      {
        transact: createTransaction().transact,
        onError: ({ error }) => {
          errors.push(error)
        }
      }
    )
    const response = await request(api, 'POST', '/api/posts')
    expect(response.status).toBe(200)
    expect(response.data).toEqual({ id: 1 })
    expect(errors).toEqual([new Error('Unable to notify')])
    expect(log).toEqual(['next'])
  })

  it('runs the callback at once outside of a request', async () => {
    const log: string[] = []
    await afterCommit(async () => log.push('callback'))
    expect(log).toEqual(['callback'])
    await expect(
      afterCommit(() => {
        throw new Error('Failed')
      })
    ).rejects.toThrow('Failed')
  })
})

describe('results', () => {
  it('sends a Response unchanged and undefined as 204', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'get text': ({ text }) => text('plain'),
          'post': () => undefined
        }
      }
    ])
    expect((await request(api, 'GET', '/api/fonts/text')).data).toBe('plain')
    const empty = await request(api, 'POST', '/api/fonts')
    expect(empty.status).toBe(204)
    expect(empty.data).toBeUndefined()
  })

  it('adds the headers of `c.header()` to a returned Response', async () => {
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            'get file': ({ header }) => {
              header('Cache-Control', 'no-store')
              header('Content-Type', 'text/csv')
              return new Response('a,b', {
                headers: { 'Content-Type': 'text/plain' }
              })
            },
            'get redirect': ({ header }) => {
              header('X-Reason', 'moved')
              return Response.redirect('https://example.com/', 302)
            },
            'get login': context => {
              setCookie(context, 'login', 'l')
              return context.redirect('https://example.com/')
            }
          }
        }
      ],
      {
        middleware: async (c, next) => {
          setCookie(c, 'session', 's')
          await next()
        }
      }
    )
    const file = await request(api, 'GET', '/api/fonts/file')
    expect(file.headers.get('Cache-Control')).toBe('no-store')
    expect(file.headers.get('Content-Type')).toBe('text/plain')
    expect(file.headers.getSetCookie()).toEqual(['session=s; Path=/'])
    expect(file.data).toBe('a,b')
    const redirect = await request(api, 'GET', '/api/fonts/redirect')
    expect(redirect.status).toBe(302)
    expect(redirect.headers.get('Location')).toBe('https://example.com/')
    expect(redirect.headers.get('X-Reason')).toBe('moved')
    expect(redirect.headers.getSetCookie()).toEqual(['session=s; Path=/'])
    const login = await request(api, 'GET', '/api/fonts/login')
    expect(login.status).toBe(302)
    expect(login.headers.getSetCookie()).toEqual([
      'session=s; Path=/',
      'login=l; Path=/'
    ])
  })

  it('answers data with 200 also for `post`, and with `c.status()`', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'post': () => ({ id: 1 }),
          'post ok': ({ status }) => {
            status(200)
            return { id: 2 }
          }
        }
      }
    ])
    expect((await request(api, 'POST', '/api/fonts')).status).toBe(200)
    expect((await request(api, 'POST', '/api/fonts/ok')).status).toBe(200)
  })

  it('uses the status and headers of the context for data', async () => {
    const api = setup([
      {
        path: 'fonts',
        authorize: true,
        actions: {
          'post': ({ status, header }) => {
            status(202)
            header('Location', '/api/fonts/1')
            return { id: 1 }
          },
          'post empty': ({ status, header }) => {
            status(205)
            header('X-Done', 'yes')
          },
          'get': () => ({})
        }
      }
    ])
    const accepted = await request(api, 'POST', '/api/fonts')
    expect(accepted.status).toBe(202)
    expect(accepted.headers.get('Location')).toBe('/api/fonts/1')
    expect(accepted.headers.get('Content-Type')).toBe('application/json')
    expect(accepted.data).toEqual({ id: 1 })
    const empty = await request(api, 'POST', '/api/fonts/empty')
    expect(empty.status).toBe(205)
    expect(empty.headers.get('X-Done')).toBe('yes')
    expect((await request(api, 'GET', '/api/fonts')).status).toBe(200)
  })

  it('keeps the cookies of middleware on data', async () => {
    const api = setup(
      [{ path: 'fonts', authorize: true, actions: { get: () => 'data' } }],
      {
        middleware: async (c, next) => {
          setCookie(c, 'session', 's')
          await next()
        }
      }
    )
    const response = await request(api, 'GET', '/api/fonts')
    expect(response.headers.getSetCookie()).toEqual(['session=s; Path=/'])
  })
})

describe('errors', () => {
  const api = setup([
    {
      path: 'fonts',
      authorize: true,
      actions: {
        'get taken': () => {
          throw new HttpError(409, {
            message: 'The name is taken.',
            errors: { name: [{ message: 'Taken' }] },
            name: 'Uni'
          })
        },
        'get teapot': () => {
          throw new HttpError(418, { type: 'Teapot', code: 'tea' })
        },
        'get crash': () => {
          throw new Error('Secret internals')
        },
        'get exception': () => {
          throw new HTTPException(413, {
            res: new Response('Too large', { status: 413 })
          })
        },
        'get forbidden': () => {
          throw new HTTPException(403)
        },
        'get login': () => {
          throw new HTTPException(401, {
            res: new Response('Unauthorized', {
              status: 401,
              headers: { 'WWW-Authenticate': 'Basic realm="Fonts"' }
            })
          })
        }
      }
    }
  ])

  it('sets `c.var.action` before the middleware of `users`', async () => {
    const actions: string[] = []
    const api = setup(
      [
        { path: 'fonts', authorize: true, actions: { 'get :id': () => 'font' } }
      ],
      {
        middleware: async (c, next) => {
          actions.push(c.var.action)
          await next()
        }
      }
    )
    await request(api, 'GET', '/api/fonts/1')
    expect(actions).toEqual(['get :id'])
  })

  it('takes the message of an HttpError as a string', async () => {
    const error = new HttpError(404, 'Unknown code')
    expect(error.toJSON()).toMatchObject({
      status: 404,
      message: 'Unknown code'
    })
  })

  it('answers an HttpError as JSON', async () => {
    const taken = await request(api, 'GET', '/api/fonts/taken')
    expect(taken.status).toBe(409)
    expect(taken.headers.get('Content-Type')).toBe('application/json')
    expect(taken.data).toEqual({
      message: 'The name is taken.',
      status: 409,
      errors: { name: [{ message: 'Taken' }] },
      name: 'Uni'
    })
    const teapot = await request(api, 'GET', '/api/fonts/teapot')
    expect(teapot.status).toBe(418)
    expect(teapot.data).toEqual({
      type: 'Teapot',
      message: 'Client Error',
      status: 418,
      code: 'tea'
    })
  })

  it('answers other errors as 500 without internals', async () => {
    const response = await request(api, 'GET', '/api/fonts/crash')
    expect(response.status).toBe(500)
    expect(response.data).toEqual({
      message: 'Internal Server Error',
      status: 500
    })
  })

  it(`answers Hono's HTTPException as JSON`, async () => {
    const response = await request(api, 'GET', '/api/fonts/exception')
    expect(response.status).toBe(413)
    expect(response.data).toEqual({
      message: 'Content Too Large',
      status: 413
    })
    const forbidden = await request(api, 'GET', '/api/fonts/forbidden')
    expect(forbidden.status).toBe(403)
    expect(forbidden.data).toEqual({ message: 'Forbidden', status: 403 })
  })

  it(`keeps the headers of an HTTPException's response`, async () => {
    const response = await request(api, 'GET', '/api/fonts/login')
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toBe('Basic realm="Fonts"')
    expect(response.headers.get('Content-Type')).toBe('application/json')
  })

  it('answers errors with a numeric `status` with that status', async () => {
    const fail = (status: number, message: string, expose?: boolean) => () => {
      throw Object.assign(new Error(message), { status, expose })
    }
    const api = createApi({
      controllers: [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            'get taken': fail(409, 'Taken', true),
            // As from a request to another service:
            'get foreign': fail(404, 'Secret'),
            'get hidden': fail(400, 'Secret', false),
            'get busy': fail(503, 'Busy', true),
            'get down': fail(502, 'Secret'),
            'get ok': fail(200, 'Secret')
          }
        }
      ],
      onError: () => {}
    })
    const answer = async (path: string) => {
      const response = await api.request(`/fonts/${path}`)
      return { status: response.status, body: await response.json() }
    }
    expect(await answer('taken')).toEqual({
      status: 409,
      body: { message: 'Taken', status: 409 }
    })
    expect(await answer('foreign')).toEqual({
      status: 404,
      body: { message: 'Not Found', status: 404 }
    })
    expect((await answer('hidden')).body.message).toBe('Bad Request')
    expect((await answer('busy')).body.message).toBe('Busy')
    expect(await answer('down')).toEqual({
      status: 502,
      body: { message: 'Server Error', status: 502 }
    })
    expect((await answer('ok')).status).toBe(500)
  })

  it('calls `onError` with the errors that answer 500 or above', async () => {
    const error = new Error('Broken')
    const onError = vi.fn()
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            'post :id/publish': () => {
              throw error
            },
            'get missing': () => {
              throw new HttpError(404)
            },
            'get wide': () => {
              throw new RangeError('Too wide')
            }
          }
        }
      ],
      { onError }
    )
    const response = await request(api, 'POST', '/api/fonts/4/publish')
    expect(response.status).toBe(500)
    expect(response.data).toEqual({
      message: 'Internal Server Error',
      status: 500
    })
    expect(onError).toHaveBeenCalledTimes(1)
    const { error: logged, req, params } = onError.mock.calls[0]![0]
    expect(logged).toBe(error)
    expect(req.url).toBe('https://example.com/api/fonts/4/publish')
    expect(params.id).toBe('4')
    expect((await request(api, 'GET', '/api/fonts/missing')).status).toBe(404)
    // `toHttpError()` of the adapter maps the error to a 422 first.
    expect((await request(api, 'GET', '/api/fonts/wide')).status).toBe(422)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('calls `onError` with the errors of other libraries', async () => {
    const error = Object.assign(new Error('No such file'), { status: 404 })
    const onError = vi.fn()
    const fail = (error: Error) => () => {
      throw error
    }
    const api = createApi({
      controllers: [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            'get file': fail(error),
            // Errors with `expose`, as those of `http-errors`, are answers to
            // the client:
            'get taken': fail(
              Object.assign(new Error('Taken'), { status: 409, expose: true })
            ),
            'get login': fail(new HTTPException(401))
          }
        }
      ],
      onError
    })
    expect((await api.request('/fonts/taken')).status).toBe(409)
    expect((await api.request('/fonts/login')).status).toBe(401)
    expect(onError).not.toHaveBeenCalled()
    expect((await api.request('/fonts/file')).status).toBe(404)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]![0].error).toBe(error)
  })

  it('passes the context to `toHttpError()` of the adapter', async () => {
    const toHttpError = vi.fn(
      ({ req, params }: Parameters<ReportError>[0]) =>
        new HttpError(503, {
          message: `${req.method} of ${params.id}`
        })
    )
    const onError = vi.fn()
    const error = new Error('Busy')
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          actions: {
            'get :id': () => {
              throw error
            }
          }
        }
      ],
      { adapter: { toHttpError }, onError }
    )
    const response = await request(api, 'GET', '/api/fonts/4')
    expect(response.status).toBe(503)
    expect(response.data.message).toBe('GET of 4')
    expect(toHttpError.mock.calls[0]![0].error).toBe(error)
    expect(onError.mock.calls[0]![0].error).toBe(error)
  })

  it('keeps the headers on error responses, but not those of the data', async () => {
    const api = setup(
      [
        {
          path: 'fonts',
          authorize: true,
          middleware: async (c, next) => {
            c.header('Cache-Control', 'public')
            await next()
          },
          actions: {
            get: context => {
              const { header } = context
              setCookie(context, 'flash', 'f')
              header('X-Request', 'r')
              header('Content-Security-Policy', 'default-src https:')
              header('Content-Disposition', 'attachment')
              header('ETag', '"1"')
              header('Location', '/api/fonts/1')
              throw new HttpError(409)
            }
          }
        }
      ],
      {
        // Sessions set their cookie before the error.
        middleware: async (c, next) => {
          setCookie(c, 'session', 's')
          await next()
        }
      }
    )
    const response = await request(api, 'GET', '/api/fonts')
    expect(response.status).toBe(409)
    expect(response.headers.getSetCookie()).toEqual([
      'session=s; Path=/',
      'flash=f; Path=/'
    ])
    expect(response.headers.get('X-Request')).toBe('r')
    expect(response.headers.get('Content-Security-Policy')).toBe(
      'default-src https:'
    )
    expect(response.headers.get('Content-Type')).toBe('application/json')
    for (const name of [
      'Cache-Control',
      'Content-Disposition',
      'ETag',
      'Location'
    ]) {
      expect(response.headers.has(name)).toBe(false)
    }
  })

  it('keeps the headers of `cors()` on error responses', async () => {
    const app = new Hono()
    app.use(cors({ origin: 'https://example.com' }))
    app.route(
      '/api',
      createApi({
        controllers: [
          {
            path: 'fonts',
            authorize: true,
            actions: {
              get: () => {
                throw new HttpError(409)
              }
            }
          }
        ]
      })
    )
    const response = await app.request('/api/fonts', {
      headers: { Origin: 'https://example.com' }
    })
    expect(response.status).toBe(409)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://example.com'
    )
  })

  it('answers the errors of the app with `createErrorHandler()`', async () => {
    const onError = vi.fn()
    const app = new Hono()
    app.use(async (c, next) => {
      setCookie(c, 'session', 's')
      if (c.req.path === '/fail') throw new Error('Boom')
      if (c.req.path === '/denied') throw new HttpError(403)
      await next()
    })
    app.onError(createErrorHandler({ onError }))
    const denied = await app.request('/denied')
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual({ message: 'Forbidden', status: 403 })
    expect(denied.headers.getSetCookie()).toEqual(['session=s; Path=/'])
    const failed = await app.request('/fail')
    expect(failed.status).toBe(500)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]![0].error).toMatchObject({ message: 'Boom' })
  })

  it('logs with `console.error()` by default, in the API and the app', async () => {
    const error = new Error('Boom')
    const fail = () => {
      throw error
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = new Hono()
    app.onError(createErrorHandler())
    app.get('/app', fail)
    app.route(
      '/api',
      createApi({
        controllers: [
          {
            path: 'fonts',
            authorize: true,
            actions: {
              'get': fail,
              'get denied': () => {
                throw new HttpError(403)
              }
            }
          }
        ]
      })
    )
    await app.request('/app')
    await app.request('/api/fonts')
    await app.request('/api/fonts/denied')
    expect(spy.mock.calls).toEqual([[error], [error]])
    spy.mockRestore()
  })
})

describe('controllers of a module', () => {
  it('routes the plain objects with a string `path`', async () => {
    const fonts = defineController({
      path: 'fonts',
      authorize: true,
      actions: { get: () => 'fonts' }
    })
    const module = {
      fonts,
      mixin: defineMixin({ actions: { 'get other': () => 'other' } }),
      helper: () => {},
      plain: {
        path: 'plain',
        authorize: true,
        actions: { get: () => 'plain' }
      },
      nested: { fonts },
      name: 'name',
      nothing: null
    }
    const api = createApi({ controllers: module })
    expect(await (await api.request('/fonts')).json()).toBe('fonts')
    expect(await (await api.request('/plain')).json()).toBe('plain')
    expect((await api.request('/other')).status).toBe(404)
    // A module namespace is such an object, here without controllers.
    expect(() => createApi({ controllers: utils })).not.toThrow()
  })
  it('routes longer paths before shorter wildcard prefixes', async () => {
    const api = createApi({
      controllers: [
        defineController({
          path: 'files',
          authorize: true,
          actions: {
            'get *': () => 'wildcard',
            'get */meta': () => 'meta'
          }
        })
      ]
    })
    expect(await (await api.request('/files/a/meta')).json()).toBe('meta')
    expect(await (await api.request('/files/a/other')).json()).toBe('wildcard')
  })
})

describe('adapters', () => {
  it('derives connect, transact, and toHttpError from a model controller and shares it with plain controllers', async () => {
    const { transact, log } = createTransaction()
    const adapter: ApiAdapter = {
      connect: () => 'db-main',
      transact,
      toHttpError: ({ error }) =>
        error instanceof RangeError
          ? new HttpError(422, { type: 'OutOfRange', message: error.message })
          : undefined
    }
    const fonts = setControllerAdapter(
      defineController({
        path: 'fonts',
        authorize: true,
        actions: {
          'get': ({ database }) => ({ database }),
          'post': ({ database }) => ({ database }),
          'get fail': () => {
            throw new RangeError('Too large')
          }
        }
      }),
      () => adapter
    )
    const health = defineController({
      path: 'health',
      authorize: true,
      actions: {
        'get': ({ database }) => ({ database }),
        'post': ({ database }) => ({ database }),
        'get fail': () => {
          throw new RangeError('Unhealthy')
        }
      }
    })
    const app = new Hono().route(
      '/',
      createApi({
        controllers: [fonts, health],
        onError: () => {}
      })
    )

    expect(await json(app, 'GET', '/fonts')).toEqual({ database: 'db-main' })
    expect(await json(app, 'POST', '/fonts')).toEqual({ database: 'trx' })
    expect(await request(app, 'GET', '/fonts/fail')).toMatchObject({
      status: 422,
      data: { type: 'OutOfRange', message: 'Too large', status: 422 }
    })

    expect(await json(app, 'GET', '/health')).toEqual({ database: 'db-main' })
    expect(await json(app, 'POST', '/health')).toEqual({ database: 'trx' })
    expect(await request(app, 'GET', '/health/fail')).toMatchObject({
      status: 422,
      data: { type: 'OutOfRange', message: 'Unhealthy', status: 422 }
    })
    expect(log).toEqual(['begin', 'commit', 'begin', 'commit'])
  })

  it('throws when two model controllers use different adapters', () => {
    const adapterA: ApiAdapter = { connect: () => 'a' }
    const adapterB: ApiAdapter = { connect: () => 'b' }
    const fonts = setControllerAdapter(
      defineController({
        path: 'fonts',
        authorize: true,
        actions: { get: () => [] }
      }),
      () => adapterA
    )
    const authors = setControllerAdapter(
      defineController({
        path: 'authors',
        authorize: true,
        actions: { get: () => [] }
      }),
      () => adapterB
    )
    expect(() => createApi({ controllers: [fonts, authors] })).toThrow(
      'Unable to mix multiple adapters in one API: mount a separate ' +
      '`createApi()` for each adapter.'
    )
  })

  it('throws when an explicit adapter conflicts with a model controller adapter', () => {
    const adapterA: ApiAdapter = { connect: () => 'a' }
    const adapterB: ApiAdapter = { connect: () => 'b' }
    const fonts = setControllerAdapter(
      defineController({
        path: 'fonts',
        authorize: true,
        actions: { get: () => [] }
      }),
      () => adapterA
    )
    expect(() =>
      createApi({ controllers: [fonts], adapter: adapterB })
    ).toThrow(
      'Unable to mix multiple adapters in one API: mount a separate ' +
      '`createApi()` for each adapter.'
    )
  })

  it('accepts an explicit adapter matching the controller adapter or with only plain controllers', async () => {
    const adapter: ApiAdapter = { connect: () => 'db-explicit' }
    const fonts = setControllerAdapter(
      defineController({
        path: 'fonts',
        authorize: true,
        actions: { get: ({ database }) => ({ database }) }
      }),
      () => adapter
    )
    const plain = defineController({
      path: 'health',
      authorize: true,
      actions: { get: ({ database }) => ({ database }) }
    })

    const withModel = new Hono().route(
      '/',
      createApi({ controllers: [fonts], adapter })
    )
    expect(await json(withModel, 'GET', '/fonts')).toEqual({
      database: 'db-explicit'
    })

    const plainOnly = new Hono().route(
      '/',
      createApi({ controllers: [plain], adapter })
    )
    expect(await json(plainOnly, 'GET', '/health')).toEqual({
      database: 'db-explicit'
    })
  })

  it('derives connect, transact, and toHttpError from users when there are no model controllers', async () => {
    const { transact, log } = createTransaction()
    const adapter: ApiAdapter = {
      connect: () => 'db-users',
      transact,
      toHttpError: ({ error }) =>
        error instanceof RangeError
          ? new HttpError(422, { type: 'OutOfRange', message: error.message })
          : undefined
    }
    const users = setControllerAdapter(
      { getUser: () => admin },
      () => adapter
    )
    const app = new Hono().route(
      '/',
      createApi({
        users,
        onError: () => {},
        controllers: [
          defineController({
            path: 'login',
            authorize: true,
            actions: {
              'get': ({ database }) => ({ database }),
              'post': ({ database }) => ({ database }),
              'get fail': () => {
                throw new RangeError('Bad input')
              }
            }
          })
        ]
      })
    )
    expect(await json(app, 'GET', '/login')).toEqual({ database: 'db-users' })
    expect(await json(app, 'POST', '/login')).toEqual({ database: 'trx' })
    expect(await request(app, 'GET', '/login/fail')).toMatchObject({
      status: 422,
      data: { type: 'OutOfRange', message: 'Bad input', status: 422 }
    })
    expect(log).toEqual(['begin', 'commit'])
  })
})

describe('types', () => {
  it('passes the input and context of any action to helpers', () => {
    const getName = ({ user, params, req }: HandlerContext) => (
      user?.id ?? params.name ?? req.path
    )
    defineController({
      path: 'fonts',
      authorize: true,
      actions: {
        'get by/:name': getName,
        'get page': defineAction({
          query: z.object({ page: z.coerce.number().optional() }),
          data: z.object({ name: z.string() }),
          handler: getName
        }),
        'get :id': getName
      }
    })
  })
})
