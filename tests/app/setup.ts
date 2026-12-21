// tests/app/setup.ts
import { Application } from '@ditojs/app'
import {
  createObjectionAdapter,
  type ObjectionAdapter,
  type ObjectionAdapterOptions
} from '@ditojs/objection'
import { createTestKnex } from '../utils/test-knex.js'

export { createTestDatabase } from '../utils/database.js'

// The application, along with the adapter of its models:
type TestApp = Application & { adapter: ObjectionAdapter }

interface TestAppOptions extends Omit<ObjectionAdapterOptions, 'models'> {
  models?: Record<string, any>
  config?: Record<string, any>
}

export function createTestApp({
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
    config: { log: { silent: true }, ...config },
    adapters: { main: adapter }
  })
  return Object.assign(app, { adapter })
}

export async function destroyTestApp(app: TestApp) {
  await app.adapter.knex?.destroy()
}
