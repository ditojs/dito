import { Hono } from 'hono'
import { createApi } from './api.ts'
import { defineController } from './define.ts'
import { createErrorHandler } from './errors.ts'
import { createHono, createHonoMiddleware } from './hono.ts'
import type { Logger } from './types.ts'

describe('createHonoMiddleware()', () => {
  const hono = (...args: Parameters<typeof createHonoMiddleware>) => {
    const app = new Hono()
    app.onError(createErrorHandler())
    app.use(...createHonoMiddleware(...args))
    app.all('/', async c => c.text((await c.req.text()) || 'text'))
    return app
  }

  const post = (app: Hono, headers: Record<string, string>, body = 'body') =>
    app.request('http://localhost/', { method: 'POST', headers, body })

  it('checks `Origin` only where a request sends it', async () => {
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' }
    const app = hono()
    expect((await post(app, form)).status).toBe(200)
    const denied = await post(app, { ...form, Origin: 'https://evil.test' })
    expect(denied.status).toBe(403)
    expect((await denied.json()).status).toBe(403)
    expect(denied.headers.has('X-Content-Type-Options')).toBe(true)
    const same = await post(app, { ...form, Origin: 'http://localhost' })
    expect(same.status).toBe(200)
    const allowed = hono({ csrf: { origin: 'https://admin.test' } })
    expect(
      (await post(allowed, { ...form, Origin: 'https://admin.test' })).status
    ).toBe(200)
    expect(
      (
        await post(hono({ csrf: false }), {
          ...form,
          Origin: 'https://evil.test'
        })
      ).status
    ).toBe(200)
  })

  it('sets the secure headers, unless turned off', async () => {
    const on = await hono().request('/')
    const off = await hono({ secureHeaders: false }).request('/')
    expect(on.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(off.headers.has('X-Content-Type-Options')).toBe(false)
  })

  it('limits bodies to 1 MB, except multipart bodies', async () => {
    const large = 'x'.repeat(1024 * 1024 + 1)
    const plain = { 'Content-Type': 'text/plain' }
    const multipart = { 'Content-Type': 'multipart/form-data; boundary=x' }
    const app = hono()
    const refused = await post(app, plain, large)
    expect(refused.status).toBe(413)
    expect((await refused.json()).status).toBe(413)
    expect((await post(app, multipart, large)).status).toBe(200)
    // Media types are case-insensitive:
    const upper = { 'Content-Type': 'Multipart/Form-Data; boundary=x' }
    expect((await post(app, upper, large)).status).toBe(200)
    expect((await post(app, plain, 'x'.repeat(1024))).status).toBe(200)
    const small = hono({ bodyLimit: { maxSize: 2 } })
    expect((await post(small, plain, 'abc')).status).toBe(413)
    const open = hono({ bodyLimit: false })
    expect((await post(open, plain, large)).status).toBe(200)
  })

  it('takes sizes with units as the body limit', async () => {
    const plain = { 'Content-Type': 'text/plain' }
    const app = hono({ bodyLimit: { maxSize: '1kb' } })
    expect((await post(app, plain, 'x'.repeat(1000))).status).toBe(200)
    expect((await post(app, plain, 'x'.repeat(1001))).status).toBe(413)
    expect(() =>
      createHonoMiddleware({ bodyLimit: { maxSize: 'large' } })
    ).toThrow(
      `Can't interpret file size: large`
    )
  })

  it('adds `cors` and `etag` when asked', async () => {
    const off = await hono().request('/')
    expect(off.headers.has('ETag')).toBe(false)
    expect(off.headers.has('Access-Control-Allow-Origin')).toBe(false)
    const on = await hono({ cors: true, etag: true }).request('/')
    expect(on.headers.has('ETag')).toBe(true)
    expect(on.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const origin = await hono({ cors: { origin: 'https://a.test' } }).request(
      '/',
      { headers: { Origin: 'https://a.test' } }
    )
    expect(origin.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://a.test'
    )
  })

  it('keeps CORS headers on 304 responses', async () => {
    const app = hono({
      cors: { origin: 'https://a.test', credentials: true },
      etag: true
    })
    const first = await app.request('/', {
      headers: { Origin: 'https://a.test' }
    })
    expect(first.status).toBe(200)
    const second = await app.request('/', {
      headers: {
        'Origin': 'https://a.test',
        'If-None-Match': first.headers.get('ETag')!
      }
    })
    expect(second.status).toBe(304)
    expect(second.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://a.test'
    )
    expect(second.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(second.headers.get('Access-Control-Expose-Headers')).toBe(
      'Dito-Record-Version,Dito-Record-Graph'
    )
  })

  it('merges an app’s `retainedHeaders` into 304 responses', async () => {
    const app = hono({
      cors: { origin: 'https://a.test' },
      etag: { retainedHeaders: ['X-Custom'] }
    })
    app.get('/custom', c => {
      c.header('X-Custom', 'kept')
      return c.text('text')
    })
    const first = await app.request('/custom', {
      headers: { Origin: 'https://a.test' }
    })
    expect(first.status).toBe(200)
    const second = await app.request('/custom', {
      headers: {
        'Origin': 'https://a.test',
        'If-None-Match': first.headers.get('ETag')!
      }
    })
    expect(second.status).toBe(304)
    expect(second.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://a.test'
    )
    expect(second.headers.get('X-Custom')).toBe('kept')
  })

  it('throws for `cors` credentials without allowed origins', () => {
    expect(() => createHonoMiddleware({ cors: { credentials: true } })).toThrow(
      `Unable to allow credentials for any origin`
    )
    expect(() =>
      createHonoMiddleware({ cors: { credentials: true, origin: '*' } })
    ).toThrow(`Unable to allow credentials for any origin`)
    expect(() =>
      createHonoMiddleware({
        cors: { credentials: true, origin: ['https://example.com'] }
      })
    ).not.toThrow()
  })

  it('lets admins on other origins use the headers of records', async () => {
    const getHeader = async (
      cors: NonNullable<Parameters<typeof hono>[0]>['cors'],
      name: string,
      method = 'GET'
    ) => {
      const response = await hono({ cors }).request('/', {
        method,
        headers: {
          'Origin': 'https://a.test',
          'Access-Control-Request-Method': 'PATCH'
        }
      })
      return response.headers.get(name)
    }
    const expose = 'Access-Control-Expose-Headers'
    const allow = 'Access-Control-Allow-Headers'
    expect(await getHeader(true, expose)).toBe(
      'Dito-Record-Version,Dito-Record-Graph'
    )
    expect(await getHeader({ exposeHeaders: ['X-Total'] }, expose)).toBe(
      'Dito-Record-Version,Dito-Record-Graph,X-Total'
    )
    // Without a list of allowed headers, all requested headers are allowed:
    expect(await getHeader(true, allow, 'OPTIONS')).toBe(null)
    expect(
      await getHeader({ allowHeaders: ['X-Token'] }, allow, 'OPTIONS')
    ).toBe('Dito-Record-Version,Dito-User,X-Token')
  })
})

describe('createHono()', () => {
  it('keeps the public URL of bodies without a `Content-Length`', async () => {
    const hono = createHono({ proxy: true })
    hono.post('/url', async c => c.text(`${c.req.url} ${await c.req.text()}`))
    const response = await hono.request('http://internal:3000/url', {
      method: 'POST',
      headers: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'shop.test'
      },
      body: new Blob(['{}']).stream(),
      duplex: 'half'
    } as RequestInit)
    expect(await response.text()).toBe('https://shop.test/url {}')
  })

  it('reads forwarded headers before custom middleware', async () => {
    let seenUrl = ''
    const hono = createHono({
      proxy: true,
      middleware: [
        async (c, next) => {
          seenUrl = c.req.url
          await next()
        }
      ]
    })
    hono.get('/check', c => c.text('ok'))
    await hono.request('http://internal:3000/check', {
      headers: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'shop.test'
      }
    })
    expect(seenUrl).toBe('https://shop.test/check')
  })

  it('reports and answers thrown values that are no errors', async () => {
    const reported: unknown[] = []
    const onError = ({ error }: { error: unknown }) => {
      reported.push(error)
    }
    const hono = createHono({ onError })
    // Some libraries reject with plain values:
    hono.get('/thrown', () => Promise.reject({ status: 404 }))
    // Also without `createHono()`:
    const api = createApi({
      onError,
      controllers: [
        defineController({
          path: 'thrown',
          authorize: true,
          actions: {
            get: () => Promise.reject('Broken')
          }
        })
      ]
    })
    for (const [app, value] of [
      [hono, { status: 404 }],
      [api, 'Broken']
    ] as const) {
      const response = await app.request('http://localhost/thrown')
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({
        status: 500,
        message: 'Internal Server Error'
      })
      expect(reported.pop()).toMatchObject({ cause: value })
      expect(reported).toEqual([])
    }
  })

  it('sends the message and data of exposed errors', async () => {
    const reported: unknown[] = []
    const hono = createHono({
      onError: ({ error }) => {
        reported.push(error)
      }
    })
    // Errors of `@ditojs/app` carry these properties:
    const fail = (status: number, expose?: boolean) => () => {
      throw Object.assign(new Error('boom'), {
        status,
        expose,
        data: { code: 'X' }
      })
    }
    hono.get('/invalid', fail(400, true))
    hono.get('/hidden', fail(503, false))
    hono.get('/unavailable', fail(503, true))
    // Errors of other libraries don't say whether they are for clients:
    hono.get('/other', fail(400))
    const answer = async (path: string) => {
      const response = await hono.request(`http://localhost/${path}`)
      return { status: response.status, body: await response.json() }
    }
    expect(await answer('invalid')).toEqual({
      status: 400,
      body: { message: 'boom', status: 400, code: 'X' }
    })
    expect(reported).toEqual([])
    expect(await answer('hidden')).toEqual({
      status: 503,
      body: { message: 'Service Unavailable', status: 503 }
    })
    expect(reported).toHaveLength(1)
    expect(await answer('unavailable')).toEqual({
      status: 503,
      body: { message: 'boom', status: 503, code: 'X' }
    })
    expect(reported).toHaveLength(2)
    expect(await answer('other')).toEqual({
      status: 400,
      body: { message: 'Bad Request', status: 400 }
    })
    expect(reported).toHaveLength(3)
  })

  describe('with `logger`', () => {
    // Collects what the loggers of the requests log, with their bindings:
    function createLogger(logs: object[], bindings = {}): Logger {
      const log = (data: object | string, message?: string) => {
        logs.push({ ...bindings, ...(data as object), message })
      }
      return {
        child: more => createLogger(logs, { ...bindings, ...more }),
        trace: log,
        debug: log,
        info: log,
        warn: log,
        error: log
      }
    }

    function createLoggedHono(logs: object[]) {
      const hono = createHono({ logger: createLogger(logs), onError() {} })
      hono.route(
        '/api',
        createApi({
          controllers: [
            defineController({
              path: 'orders',
              authorize: true,
              actions: {
                'get': ({ logger }) => {
                  logger!.info({ count: 2 }, 'Listing orders')
                  return []
                },
                'get broken': () => {
                  throw new Error('Broken')
                }
              }
            })
          ],
          users: { getUser: () => ({ id: 7 }) },
          onError() {}
        })
      )
      return hono
    }

    it('logs the requests of APIs, with an id of the request', async () => {
      const logs: any[] = []
      const hono = createLoggedHono(logs)
      await hono.request('http://localhost/api/orders')
      await hono.request('http://localhost/api/orders/broken')
      expect(logs).toEqual([
        {
          requestId: expect.any(String),
          user: { id: 7 },
          count: 2,
          message: 'Listing orders'
        },
        {
          requestId: logs[0].requestId,
          method: 'GET',
          path: '/api/orders',
          status: 200,
          durationMs: expect.any(Number),
          user: { id: 7 },
          message: expect.stringMatching(/^GET \/api\/orders 200 \d+ms$/)
        },
        expect.objectContaining({ path: '/api/orders/broken', status: 500 })
      ])
      expect(logs[2].requestId).not.toBe(logs[0].requestId)
    })

    it('logs failed requests outside of APIs, not successful ones', async () => {
      const logs: any[] = []
      const hono = createLoggedHono(logs)
      hono.get('/file.txt', c => c.text('file'))
      await hono.request('http://localhost/file.txt')
      expect(logs).toEqual([])
      await hono.request('http://localhost/missing')
      expect(logs).toEqual([
        expect.objectContaining({
          method: 'GET',
          path: '/missing',
          status: 404
        })
      ])
    })

    it('logs each request on one line', async () => {
      const logs: any[] = []
      const hono = createLoggedHono(logs)
      await hono.request('http://localhost/a%0D%0Ab%1B%C2%85%E2%80%A8c')
      await hono.request('http://localhost/%C3%BCber%20uns')
      expect(logs).toEqual([
        expect.objectContaining({
          path: '/a\r\nb\x1b\x85\u2028c',
          message: expect.stringMatching(
            /^GET \/a%0D%0Ab%1B%C2%85%E2%80%A8c 404 \d+ms$/
          )
        }),
        expect.objectContaining({
          path: '/über uns',
          message: expect.stringMatching(/^GET \/über uns 404 \d+ms$/)
        })
      ])
    })

    it('logs errors with the id that the response carries', async () => {
      const logs: any[] = []
      const hono = createHono({ logger: createLogger(logs) })
      hono.route(
        '/api',
        createApi({
          controllers: [
            defineController({
              path: 'orders',
              authorize: true,
              actions: {
                get() {
                  throw new Error('Broken')
                }
              }
            })
          ]
        })
      )
      const response = await hono.request('http://localhost/api/orders')
      expect(response.status).toBe(500)
      const requestId = response.headers.get('X-Request-Id')
      expect(requestId).toEqual(expect.any(String))
      expect(logs).toEqual([
        { requestId, err: new Error('Broken'), message: undefined },
        expect.objectContaining({ requestId, status: 500 })
      ])
    })

    it('gives handlers no logger without it', async () => {
      const hono = createHono()
      hono.route(
        '/api',
        createApi({
          controllers: [
            defineController({
              path: 'orders',
              authorize: true,
              actions: { get: ({ logger }) => ({ hasLogger: !!logger }) }
            })
          ]
        })
      )
      const response = await hono.request('http://localhost/api/orders')
      expect(await response.json()).toEqual({ hasLogger: false })
    })
  })
})
