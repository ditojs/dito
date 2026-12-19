import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { Hono } from 'hono'
import { contextStorage } from 'hono/context-storage'
import type { HttpBindings } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import type { InlineConfig, UserConfigFn, ViteDevServer } from 'vite'
import { asArray, isArray, isFunction, isString } from '@ditojs/utils'
import {
  isAuthorized,
  type Authorize,
  type CreateApiOptions,
  type DitoEnv
} from '@ditojs/server'
import { createRequestContext } from '@ditojs/server/internal'
import { normalizeBase } from './normalizeBase.ts'

// The admin as a Hono app, for the host to mount with
// `app.route(admin.base, admin)`.

export interface CreateAdminOptions {
  // The path the admin is served at, such as `/admin`.
  base: string
  // The built admin, served without `vite`.
  dist?: string
  // `dito.api` in the browser, such as `url` and `users`.
  api?: Record<string, unknown>
  // `dito.settings` in the browser.
  settings?: Record<string, unknown>
  // The users that `authorize` checks, as in `createApi()`. Their middleware
  // runs only on the requests that `authorize` checks.
  users?: CreateApiOptions['users']
  // Who may load the files below `views/`, as in `createApi()`: `true` for
  // anyone, a role or a list of roles, of which the user needs one, or a
  // function of `c`. Denied requests get 401, or 403 with a user.
  authorize: Authorize
  // The Vite config of development, such as `defineAdminViteConfig()` from
  // `@ditojs/admin/vite`, or the path of the file that exports it.
  // With it, Vite serves the admin's sources, which needs the Node server of
  // `@hono/node-server`. Vite's own urls, such as `/@fs/`, stay open, so only
  // use it in development. The HMR websocket listens on its `server.port`, by
  // default a free one.
  vite?: InlineConfig | UserConfigFn | string
}

export type AdminServer = Hono<DitoEnv> & {
  // The path the admin is served at, without a trailing slash, such as
  // `/admin`, and an empty string at the root.
  base: string
  // Stops Vite in development.
  stop: () => Promise<void>
}

export function createAdmin(options: CreateAdminOptions): AdminServer {
  const { users, authorize, api = {}, settings = {} } = options
  const base = normalizeBase(options.base)
  const isProtected = authorize !== true
  // Without `users`, there is no user whose roles could match.
  if (!users && asArray(authorize).some(isString)) {
    throw new Error('Unable to check the roles of the admin without `users`.')
  }
  const getFilePath = (pathname: string) => pathname.slice(base.length)
  const app = new Hono<DitoEnv>()
  let stop = async () => {}

  const dito = { base, api, settings }
  const script = `window.dito = ${JSON.stringify(dito, null, 2)}`
  app.get(
    '/dito.js',
    () =>
      new Response(script, {
        headers: {
          'Cache-Control': 'no-cache',
          'Content-Type': 'text/javascript; charset=utf-8'
        }
      })
  )
  if (isProtected) {
    // Case-insensitive file systems serve the views in any case, Windows also
    // as `views.`, `views ` or `views::$INDEX_ALLOCATION`, and Vite behind
    // more than one slash, which the route of `authorize` doesn't match.
    app.use('*', async (c, next) => {
      const file = getFilePath(c.req.path)
      if (viewsPathPattern.test(file) && !file.startsWith('/views/')) {
        return c.text('Not Found', 404)
      }
      await next()
    })
    const handlers = [contextStorage(), ...asArray(users?.middleware)]
    app.use('/views/*', ...handlers, async (c, next) => {
      const user = (await users?.getUser(c)) ?? null
      c.set('user', user)
      if (await isAuthorized(createRequestContext(c), authorize)) return next()
      return user ? c.text('Forbidden', 403) : c.text('Unauthorized', 401)
    })
  }

  if (options.vite) {
    const vite = startVite(options.vite, base)
    // A failed start reaches the requests through `await vite`.
    vite.catch(() => {})
    app.all('*', async c => {
      const { incoming, outgoing } = c.env as HttpBindings
      // Vite only serves `base` with its trailing slash.
      if (c.req.path === base) {
        incoming.url = `${base}/${new URL(c.req.url).search}`
      }
      ;(await vite).middlewares(incoming, outgoing)
      return RESPONSE_ALREADY_SENT
    })
    stop = async () => {
      await (await vite.catch(() => null))?.close()
    }
  } else {
    if (!options.dist) {
      throw new Error('Unable to serve the admin without `vite` or `dist`.')
    }
    const root = path.resolve(options.dist)
    app.get(
      '*',
      async (c, next) => {
        await next()
        // Hashed build files never change, and shared caches don't keep
        // protected views. Set it here, as `onFound` of `serveStatic()` runs
        // too late for headers.
        const file = getFilePath(c.req.path)
        c.header(
          'Cache-Control',
          c.res.status === 200 && buildFilePattern.test(file)
            ? isProtected && viewsPathPattern.test(file)
              ? 'private, max-age=31536000, immutable'
              : 'public, max-age=31536000, immutable'
            : 'no-cache'
        )
      },
      serveStatic({
        root,
        // Paths of other files than scripts and styles are routes of the
        // admin, unless the file exists.
        rewriteRequestPath: pathname => {
          const file = getFilePath(pathname)
          let stats: fs.Stats | undefined
          try {
            stats = fs.statSync(path.join(root, file), {
              throwIfNoEntry: false
            })
          } catch {
            // Paths over the filesystem limit (e.g. ENAMETOOLONG) are not
            // files.
          }
          return stats?.isFile() || /\.(js|css)$/.test(file)
            ? file
            : '/index.html'
        }
      })
    )
  }

  return Object.assign(app, { base, stop })
}

const buildFilePattern = /^\/(assets|views)\/[^/]+\.\w+$/
// With the `u` flag, it also matches the `ſ` that file systems read as `s`.
const viewsPathPattern = /^\/+views[/.:\s]/iu

async function startVite(
  configOrFile: InlineConfig | UserConfigFn | string,
  base: string
): Promise<ViteDevServer> {
  const { createServer, loadConfigFromFile, mergeConfig } = await import('vite')
  const env = { command: 'serve', mode: 'development' } as const
  const config: InlineConfig = isString(configOrFile)
    ? {
        ...(await loadConfigFromFile(
          env,
          path.resolve(configOrFile),
          undefined,
          undefined,
          undefined,
          'native'
        ))!.config,
        configFile: false
      }
    : isFunction(configOrFile)
      ? await configOrFile(env)
      : configOrFile
  const port = config.server?.port ?? (await getFreePort())
  return createServer(
    mergeConfig(
      mergeConfig(
        {
          server: {
            // Watch the Dito.js packages, although they're in `node_modules`.
            watch: { ignored: ['!**/node_modules/@ditojs/**'] }
          }
        },
        config
      ),
      {
        // The base of the admin wins over the config's own, which only
        // `vite build` reads.
        base: `${base}/`,
        server: {
          middlewareMode: true,
          // The client uses `ws` unless Vite runs on HTTPS, also on pages
          // served over HTTPS.
          ws: { port, protocol: config.server?.https ? 'wss' : 'ws' }
        }
      }
    )
  )
}

function getFreePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}
