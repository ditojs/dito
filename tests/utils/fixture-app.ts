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
import {
  defineModelController as defineDrizzleModelController,
  type Model as DrizzleModel,
  type ModelControllerDefinition as DrizzleModelControllerDefinition
} from '@ditojs/drizzle'
import { hyphenate } from '@ditojs/utils'
import {
  createDrizzleTestApp,
  createTestApp,
  serveTestApp,
  type DrizzleTestApp
} from './app.js'
import { createTestDatabase } from './database.js'
import { waitForUrl } from './net.js'

type TestApp = ReturnType<typeof createTestApp>
type ServeOptions = NonNullable<Parameters<typeof serveTestApp<TestApp>>[1]>

// A started scenario, with the app of its models:
interface Scenario<TApp> {
  app: TApp
  url: string
  reset: () => Promise<void>
  stop: () => Promise<void>
}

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
 * Scenarios pass finds, graphs, relations, etc., and actions of their own.
 */
export function defineScenarioController(
  definition: ModelControllerDefinition
) {
  return defineModelController({
    authorize: true,
    ...definition,
    actions: { ...crudActions, ...definition.actions }
  })
}

/**
 * Defines a model controller of Drizzle models that allows the usual CRUD
 * actions to everyone, as `defineScenarioController()` does.
 */
export function defineDrizzleScenarioController(
  definition: DrizzleModelControllerDefinition
) {
  return defineDrizzleModelController({
    authorize: true,
    ...definition,
    actions: { ...crudActions, ...definition.actions }
  })
}

const crudActions = {
  'get': true,
  'post': true,
  'get :id': true,
  'patch :id': true,
  'delete :id': true
} as const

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
  /** Options of the adapter, e.g. those of the assets. */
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
  const createdUsers = users?.(app.adapter)
  await createTestDatabase(app)
  await setup?.(app)
  const { url, close } = await serveTestApp(app, {
    host,
    port,
    users: createdUsers ? () => createdUsers : undefined,
    controllers: context =>
      addModelControllers(
        controllers?.(context) ?? [],
        modelClasses.map(model => [model.name, model]),
        (model, path) => defineScenarioController({ model, path })
      ),
    routes,
    admin: getScenarioAdmin(dirname, api)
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
  const test = defineScenarioTest(() => startScenario(options))
  // Expose the options to start the scenario by hand, see `scripts/serve.ts`:
  return Object.assign(test, { options })
}

export interface DrizzleScenarioOptions {
  /** The scenario's directory, usually `import.meta.dirname`. */
  dirname: string
  /** The Drizzle models to register, by their names. Rows are deleted before
   * each test, in reverse order, as in `ScenarioOptions`. */
  models: Record<string, DrizzleModel>
  /** The SQL that creates the tables of the models. */
  ddl: string
  /** Controllers, defined once the app is set up. Models without one get one
   * from `defineDrizzleScenarioController()`, as in `ScenarioOptions`. */
  controllers?: (context: { app: DrizzleTestApp }) => ControllerDefinition[]
  /** Merged into the admin's api config. */
  api?: Record<string, unknown>
  /** Runs before each test, after the default reset, e.g. to seed data. */
  beforeEach?: (app: DrizzleTestApp) => Promise<void>
}

/**
 * Starts the embedded Dito app of a scenario with Drizzle models, as
 * `startScenario()` does with Objection models.
 */
export async function startDrizzleScenario({
  dirname,
  models,
  ddl,
  controllers,
  api,
  beforeEach
}: DrizzleScenarioOptions): Promise<Scenario<DrizzleTestApp>> {
  const app = await createDrizzleTestApp(models, ddl)
  const { adapter } = app
  const { url, close } = await serveTestApp(app, {
    controllers: context =>
      addModelControllers(
        controllers?.(context) ?? [],
        Object.entries(models),
        (model, path) => defineDrizzleScenarioController({ model, path })
      ),
    admin: getScenarioAdmin(dirname, api)
  })
  await waitForUrl(`${url}/admin/`)

  const reset = async () => {
    for (const model of Object.values(models).toReversed()) {
      await adapter.db.delete(model.table)
    }
    await beforeEach?.(app)
  }

  const stop = async () => {
    app.off('error', app.logError)
    await close()
    await adapter.db.$client.close()
  }

  return { app, url, reset, stop }
}

/**
 * Returns a Playwright test object for a scenario with Drizzle models, as
 * `defineScenario()` does with Objection models.
 */
export function defineDrizzleScenario(options: DrizzleScenarioOptions) {
  return defineScenarioTest(() => startDrizzleScenario(options))
}

function defineScenarioTest<TApp>(start: () => Promise<Scenario<TApp>>) {
  let scenario: Scenario<TApp>

  return base.extend<
    { url: string; app: TApp; reset: void },
    { workerUrl: string }
  >({
    workerUrl: [
      async ({ browser }, use) => {
        scenario = await start()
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

    // The app of the scenario, e.g. to seed its database:
    app: async ({ url: _url }, use) => {
      await use(scenario.app)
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
}

// Adds the controllers of the models that have none at the path of their
// plural, e.g. `widgets` for `Widget`:
function addModelControllers<M>(
  definitions: ControllerDefinition[],
  models: [name: string, model: M][],
  define: (model: M, path: string) => ControllerDefinition
) {
  const paths = definitions.map(({ path }) => path)
  return [
    ...definitions,
    ...models
      .map(([name, model]) => ({ model, path: `${hyphenate(name)}s` }))
      .filter(({ path }) => !paths.includes(path))
      .map(({ model, path }) => define(model, path))
  ]
}

function getScenarioAdmin(dirname: string, api?: Record<string, unknown>) {
  return {
    name: path.basename(dirname),
    views: path.join(dirname, 'views.ts'),
    api
  }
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
