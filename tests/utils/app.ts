// tests/utils/app.ts
import path from 'path'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import type { Hono } from 'hono'
import { createAdmin } from '@ditojs/admin/server'
import { defineAdminViteConfig } from '@ditojs/admin/vite'
import type { Users } from '@ditojs/auth'
import {
  createApi,
  createHono,
  type ApiAdapter,
  type ControllerDefinition
} from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import {
  createObjectionAdapter,
  type ObjectionAdapter,
  type ObjectionAdapterOptions
} from '@ditojs/objection'
import { createDrizzleAdapter, type Model } from '@ditojs/drizzle'
import { Application } from '@ditojs/app'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { createTestKnex } from './test-knex.js'

// The application, along with the adapter of its models:
type TestApp = Application & { adapter: ObjectionAdapter }

interface TestAppOptions extends Omit<ObjectionAdapterOptions, 'models'> {
  services?: Record<string, any>
  models?: Record<string, any>
  config?: Record<string, any>
}

const adminRoot = path.resolve(import.meta.dirname, 'admin-app')

// Listen on a loopback address and reach the app through it, as other processes
// can bind the port of a server that listens on all addresses to a specific
// address, and then receive its connections.
const host = '127.0.0.1'

export function createTestApp({
  services,
  models,
  config,
  ...options
}: TestAppOptions = {}): TestApp {
  const adapter = createObjectionAdapter({
    knex: createTestKnex(),
    models: models ?? {},
    ...options
  })
  const app = new Application({
    config: {
      log: { silent: true },
      env: 'development',
      ...config
    },
    services: services ?? {},
    adapters: { main: adapter }
  })
  return Object.assign(app, { adapter })
}

export type DrizzleTestApp = Awaited<ReturnType<typeof createDrizzleTestApp>>

/**
 * Creates an application with the Drizzle adapter of `models`, on a PGlite
 * database with the tables that `ddl` creates.
 */
export async function createDrizzleTestApp(
  models: Record<string, Model>,
  ddl: string
) {
  const client = await PGlite.create()
  await client.exec(ddl)
  const adapter = createDrizzleAdapter({
    models,
    database: relations => drizzle({ client, relations })
  })
  const app = new Application({
    config: { log: { silent: true }, env: 'development' },
    adapters: { main: adapter }
  })
  return Object.assign(app, { adapter })
}

// The application, along with the adapter of its models, Objection's or
// Drizzle's:
type ServedApp = Application & { adapter: ApiAdapter }

interface ServeTestAppOptions<TApp extends ServedApp = TestApp> {
  host?: string
  port?: number
  /** The users of the API, who log in through one of the controllers. Without
   * them, the admin gets a stubbed user. */
  users?: (adapter: TApp['adapter']) => Users
  /** The controllers of `/api`, defined once the app is set up, as they read
   * its models. */
  controllers?: (context: {
    app: TApp
    users?: Users
  }) => ControllerDefinition[]
  /** Routes of the test itself, before the API and the admin. */
  routes?: (hono: Hono) => void
  admin?: {
    /** Name of the scenario, used for its Vite cache directory. */
    name: string
    /** Path to the scenario's views module, aliased as `#views`. */
    views: string
    /** Merged into the admin's api config. */
    api?: Record<string, unknown>
  }
}

// The user of the stubbed session and of the account settings:
const stubbedUser = { id: 1, username: 'test', name: 'Test' }

/**
 * Sets up `app` and serves its API and admin until `close()`.
 */
export async function serveTestApp<TApp extends ServedApp>(
  app: TApp,
  options: ServeTestAppOptions<TApp> = {}
) {
  const { adapter } = app
  const users = options.users?.(adapter)
  await app.setup()
  // Without the secure headers, as their content security policy blocks the
  // admin's vite client, e.g. its websocket.
  const hono = createHono({ secureHeaders: false })
  options.routes?.(hono)
  if (!users) {
    hono.get('/api/users/capabilities', c => c.json({}))
    hono.get('/api/users/self', c => c.json(stubbedUser))
  }
  hono.route(
    '/api',
    createApi({
      controllers: options.controllers?.({ app, users }) ?? [],
      users,
      adapter
    })
  )
  const admin = options.admin && (await createTestAdmin(options.admin))
  if (admin) {
    hono.route(admin.base, admin)
  }
  const { host: hostname = host, port = 0 } = options
  const { server, close } = await serve(hono, {
    host: hostname,
    port,
    services: admin ? [app, admin] : [app]
  })
  const address = server.address() as AddressInfo
  return {
    url: `http://${hostname}:${address.port}`,
    async close() {
      // Don't wait for the connections that browsers keep alive:
      ;(server as Server).closeAllConnections()
      await close()
    }
  }
}

const isSource = import.meta.resolve('@ditojs/admin/vite').endsWith('.ts')

async function createTestAdmin({
  views,
  api
}: NonNullable<ServeTestAppOptions['admin']>) {
  const workerId = process.env.TEST_PARALLEL_INDEX ?? '0'
  return createAdmin({
    base: '/admin',
    api: { url: '/api/', ...api },
    authorize: true,
    vite: defineAdminViteConfig({
      // All scenarios share one admin entry, which imports `#views`.
      root: adminRoot,
      base: '/admin',
      // Resolve `#views` through a plugin rather than `resolve.alias` so all
      // scenarios on a worker share one dep-optimization cache hash:
      plugins: [
        {
          name: 'scenario-views',
          resolveId: id => (id === '#views' ? views : null)
        }
      ],
      css: {
        preprocessorOptions: {
          scss: {
            silenceDeprecations: ['import']
          }
        }
      },
      // Skip the depsOptimizer discovery scan so vite doesn't dispatch
      // background `resolveId`/`load`/`transform` calls during startup.  The
      // scan's in-flight promises aren't canceled by `discover.cancel()` at
      // teardown (vite 8) and stay stuck in `pluginContainer._processesing`,
      // making `pluginContainer.close()` hang indefinitely on workers that
      // never visit /admin/ (e.g. programmatic-only playwright workers).
      // Same workaround vitest applies for tests, see vitest commit e379f64.
      // Against built packages, pre-bundle the admin and its shared peer
      // dependencies once per worker so browser page loads stay fast:
      optimizeDeps: {
        noDiscovery: true,
        include: isSource
          ? []
          : [
              '@ditojs/admin', '@ditojs/ui', '@ditojs/utils', 'vue',
              'vue-router'
            ]
      },
      // Give each worker its own cache so concurrent workers don't collide,
      // while scenarios running sequentially on a worker reuse it:
      cacheDir: path.resolve(
        import.meta.dirname,
        '../node_modules/.vite-e2e',
        `worker-${workerId}`
      )
    })
  })
}
