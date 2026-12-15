import { vi } from 'vitest'
import type { AddressInfo } from 'net'
import { Application } from '../app/Application.ts'
import type { Context, Next } from '../types.ts'

describe('handleRoute()', () => {
  const middleware = vi.fn((ctx: Context, next: Next) => next())

  const app = new Application({
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      server: { host: '127.0.0.1', port: 0 }
    }
  })
  app.addRoute('get', '/books', false, middleware)
  app.addRoute('post', '/books', false, middleware)
  app.addRoute('delete', '/authors', false, middleware)
  // The remaining middleware, after the one that handles routes:
  app.use((ctx, next) => {
    if (ctx.query.handled) {
      ctx.status = 200
      ctx.body = 'handled'
    } else {
      return next()
    }
  })

  async function request(method: string, path: string) {
    const { port } = app.server!.address() as AddressInfo
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method })
    return {
      status: response.status,
      allow: response.headers.get('allow'),
      text: await response.text()
    }
  }

  beforeAll(async () => {
    await app.start()
  })

  afterAll(async () => {
    await app.stop()
  })

  it('calls the middleware of found routes', async () => {
    // The middleware calls `next()`, which continues with the remaining one:
    expect(await request('GET', '/books?handled=1')).toMatchObject({
      status: 200,
      text: 'handled'
    })
    expect(middleware).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ app, path: '/books' }),
      expect.any(Function)
    )
  })

  it('responds with the status and allowed methods of the router', async () => {
    expect(await request('DELETE', '/books')).toMatchObject({
      status: 405,
      allow: 'GET, POST, HEAD'
    })
  })

  it('responds with 404 when the router provides no status', async () => {
    expect(await request('GET', '/unknown')).toMatchObject({
      status: 404,
      allow: null
    })
  })

  it('keeps responses of the remaining middleware', async () => {
    expect(await request('DELETE', '/books?handled=1')).toEqual({
      status: 200,
      allow: null,
      text: 'handled'
    })
  })
})
