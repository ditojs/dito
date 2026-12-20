import { defineDrizzleScenario } from '../../utils/fixture-app.js'
import { Book, ddl } from './models/Book.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Book },
  ddl
})
