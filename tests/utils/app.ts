// tests/utils/app.ts
import path from 'path'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import type { Hono } from 'hono'
import type { Knex } from 'knex'
import { createAdmin } from '@ditojs/admin/server'
import { defineAdminViteConfig } from '@ditojs/admin/vite'
import type { Users } from '@ditojs/auth'
import {
  createApi,
  createHono,
  type ControllerDefinition
} from '@ditojs/next'
import { serve } from '@ditojs/next/node'
import { createObjectionAdapter } from '@ditojs/objection'
import { Application } from '@ditojs/server'
import { createTestKnex } from './test-knex.js'

type TestApp = Application & { knex: Knex }

interface TestAppOptions {
  services?: Record<string, any>
  models?: Record<string, any>
  config?: Record<string, any>
  validator?: ConstructorParameters<typeof Application>[0]['validator']
}

const adminRoot = path.resolve(import.meta.dirname, 'admin-app')

// Listen on a loopback address and reach the app through it, as other processes
// can bind the port of a server that listens on all addresses to a specific
// address, and then receive its connections.
const host = '127.0.0.1'

export function createTestApp(
  options: TestAppOptions = {}
): TestApp {
  const knex = createTestKnex()

  const app = new Application({
    config: {
      app: { normalizePaths: true },
      log: { silent: true },
      env: 'development',
      knex,
      ...options.config
    },
    services: options.services ?? {},
    models: options.models ?? {},
    ...(options.validator && { validator: options.validator })
  }) as TestApp

  return app
}

type Adapter = ReturnType<typeof createObjectionAdapter>

interface ServeTestAppOptions {
  host?: string
  port?: number
  /** The users of the API, who log in through one of the controllers. Without
   * them, the admin gets a stubbed user. */
  users?: (adapter: Adapter) => Users
  /** The controllers of `/api`, defined once the app is set up, as they read
   * its models. */
  controllers?: (context: {
    app: TestApp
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
export async function serveTestApp(
  app: TestApp,
  options: ServeTestAppOptions = {}
) {
  await app.setup()
  const adapter = createObjectionAdapter(app)
  const users = options.users?.(adapter)
  // Without the secure headers, as their content security policy blocks the
  // admin's vite client, e.g. its websocket.
  const hono = createHono({ secureHeaders: false })
  options.routes?.(hono)
  if (!users) {
    hono.get('/api/capabilities', c => c.json({}))
    hono.get('/api/self', c => c.json(stubbedUser))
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
    hono.route('/admin', admin)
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

async function createTestAdmin({
  name,
  views,
  api
}: NonNullable<ServeTestAppOptions['admin']>) {
  return createAdmin({
    base: '/admin',
    api: { url: '/api/', normalizePaths: true, ...api },
    authorize: true,
    vite: await defineAdminViteConfig({
      // All scenarios share one admin entry, which imports `#views`.
      root: adminRoot,
      base: '/admin',
      mode: 'development',
      resolve: {
        alias: [
          {
            find: '#views',
            replacement: views
          }
        ]
      },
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
      optimizeDeps: { noDiscovery: true, include: [] },
      // Give each checkout, scenario and worker its own cache, as their
      // vite servers optimize dependencies concurrently, and they share the
      // admin root:
      cacheDir: path.resolve(
        import.meta.dirname,
        '../node_modules/.vite-e2e',
        name,
        process.env.TEST_PARALLEL_INDEX ?? '0'
      )
    })
  })
}
