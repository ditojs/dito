import path from 'path'
import type { Browser, Page } from '@playwright/test'
import { test as base } from './browser-errors.js'
import type { ControllerDefinition } from '@ditojs/server'
import {
  defineModelController,
  type Model,
  type ModelControllerDefinition,
  type ObjectionAdapterOptions
} from '@ditojs/objection'
import { hyphenate } from '@ditojs/utils'
import { createTestApp, serveTestApp } from './app.js'
import { createTestDatabase } from './database.js'
import { waitForUrl } from './net.js'

type TestApp = ReturnType<typeof createTestApp>
type ServeOptions = NonNullable<Parameters<typeof serveTestApp>[1]>

/** Visit the admin once to warm its Vite dev server, so the first test
 * doesn't pay the cold-compile cost (avoids timeouts in CI). */
export async function warmAdmin(browser: Browser, url: string): Promise<void> {
  const page = await browser.newPage()
  try {
    await page.goto(`${url}/admin/`, { waitUntil: 'networkidle' })
  } finally {
    await page.close()
  }
}

/**
 * Defines a model controller that allows the usual CRUD actions to everyone.
 * Scenarios pass scopes, graphs, relations, etc., and actions of their own.
 */
export function defineScenarioController(
  definition: ModelControllerDefinition
) {
  return defineModelController({
    authorize: true,
    ...definition,
    actions: {
      'get': true,
      'post': true,
      'get :id': true,
      'patch :id': true,
      'delete :id': true,
      ...definition.actions
    }
  })
}

export interface ScenarioOptions {
  /** The scenario's directory, usually `import.meta.dirname`. */
  dirname: string
  /** Models to register. Rows are deleted before each test, in reverse
   * order, so list related models after the ones they depend on. */
  models: Record<string, typeof Model>
  /** The users who log in through one of the controllers, instead of the
   * stubbed session. */
  users?: ServeOptions['users']
  /** Controllers, defined once the app is set up. Models without a controller
   * at the path of their plural (e.g. `widgets` for `Widget`) get one from
   * `defineScenarioController()`. */
  controllers?: ServeOptions['controllers']
  /** Routes of the scenario itself, before the API and the admin. */
  routes?: ServeOptions['routes']
  /** Extra tables to clear before the models, e.g. join tables. */
  tables?: string[]
  /** Extra config merged into the app config. */
  config?: Record<string, unknown>
  /** Options of the adapter, e.g. the models that store sessions. */
  adapter?: Omit<ObjectionAdapterOptions, 'knex' | 'models'>
  /** Merged into the admin's api config, e.g. `users` with the path of the
   * users' controller. */
  api?: Record<string, unknown>
  /** By default a loopback address and a free port. */
  host?: string
  port?: number
  /** Runs once after the database is created, before the app starts, e.g.
   * to create join tables that `createTestDatabase()` doesn't derive. */
  setup?: (app: TestApp) => Promise<void>
  /** Runs before each test, after the default reset. Use it to clear extra
   * tables or to seed data. */
  beforeEach?: () => Promise<void>
}

/**
 * Starts the embedded Dito app of a scenario (PGlite-backed, Vite-served
 * admin), with a `reset()` function that resets its models and seeds them.
 */
export async function startScenario({
  dirname,
  models,
  users,
  controllers,
  routes,
  tables = [],
  config,
  adapter,
  api,
  host,
  port,
  setup,
  beforeEach
}: ScenarioOptions) {
  const modelClasses = Object.values(models)
  const app = createTestApp({ models, config, ...adapter })
  await createTestDatabase(app)
  await setup?.(app)
  const { url, close } = await serveTestApp(app, {
    host,
    port,
    users,
    controllers(context) {
      const definitions: ControllerDefinition[] = controllers?.(context) ?? []
      const paths = definitions.map(({ path }) => path)
      return [
        ...definitions,
        ...modelClasses
          .map(model => ({ model, path: `${hyphenate(model.name)}s` }))
          .filter(({ path }) => !paths.includes(path))
          .map(defineScenarioController)
      ]
    },
    routes,
    admin: {
      name: path.basename(dirname),
      views: path.join(dirname, 'views.ts'),
      api
    }
  })
  await waitForUrl(`${url}/admin/`)

  const reset = async () => {
    for (const table of tables) {
      await app.adapter.knex.table(table).delete()
    }
    for (const modelClass of modelClasses.toReversed()) {
      await modelClass.query().delete()
    }
    await beforeEach?.()
  }

  /** Stops the server and releases the knex connection. */
  const stop = async () => {
    // Suppress errors during teardown — closing connections triggers
    // expected "Premature close" errors from in-flight responses.
    app.off('error', app.logError)
    await close()
    await app.adapter.knex.destroy()
  }

  return { app, url, reset, stop }
}

/**
 * Returns a Playwright test object for a scenario: one app per worker, exposed
 * through the `url` fixture, with the scenario's models reset before each test.
 */
export function defineScenario(options: ScenarioOptions) {
  let scenario: Awaited<ReturnType<typeof startScenario>>

  const test = base.extend<
    { url: string; reset: void },
    { workerUrl: string }
  >({
    workerUrl: [
      async ({ browser }, use) => {
        scenario = await startScenario(options)
        await warmAdmin(browser, scenario.url)
        try {
          await use(scenario.url)
        } finally {
          await scenario.stop()
        }
      },
      // Starting the app and compiling its admin takes as long as it takes,
      // e.g. while the other workers compile theirs:
      { scope: 'worker', timeout: 0 }
    ],

    url: async ({ workerUrl }, use) => {
      await use(workerUrl)
    },

    // Tests share one database per worker, so reset it before each test.
    // Requesting `url` boots the app, which binds the models to its knex.
    reset: [
      async ({ url: _url }, use) => {
        await scenario.reset()
        await use()
      },
      { auto: true }
    ]
  })

  // Expose the options to start the scenario by hand, see `scripts/serve.ts`:
  return Object.assign(test, { options })
}

/**
 * Returns `seed` and `saveAndFetch` helpers for a model + REST resource.
 */
export function createModelHelpers<M extends typeof Model>(
  ModelClass: M,
  resource: string,
  defaults: Record<string, unknown> = {}
) {
  async function seed(data: Record<string, unknown> = {}) {
    const instance = await ModelClass.query().insert({ ...defaults, ...data })
    return instance.$id() as number
  }

  async function saveAndFetch(
    page: Page,
    id: number
  ): Promise<InstanceType<M>> {
    const saved = page.waitForResponse(
      resp => (
        resp.url().includes(`/api/${resource}/${id}`) &&
        resp.request().method() === 'PATCH' &&
        resp.ok()
      )
    )
    await page
      .locator('button.dito-button[type="submit"]')
      .first()
      .click()
    await saved
    const instance = await ModelClass.query().findById(id)
    if (!instance) {
      throw new Error(`${ModelClass.name} ${id} not found`)
    }
    return instance as InstanceType<M>
  }

  return { seed, saveAndFetch }
}
