import { Application } from '@ditojs/app'
import { createTestKnex } from '../../../../tests/utils/test-knex.ts'
import {
  createObjectionAdapter,
  type ObjectionAdapter,
  type ObjectionAdapterOptions
} from '../index.ts'

export { createTestDatabase } from '../../../../tests/utils/database.ts'

// The application, along with the adapter of its models:
type TestApp = Application & { adapter: ObjectionAdapter }

interface TestAppOptions extends Omit<ObjectionAdapterOptions, 'models'> {
  models?: Record<string, any>
  config?: Record<string, any>
}

// The same as `createTestApp()` in `tests/app/setup.ts`, with the adapter of
// the sources instead of the one that the package declares:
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
