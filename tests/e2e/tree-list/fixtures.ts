import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Library } from './models/Library.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Library },
  // Defined explicitly, as the plural of `Library` isn't `Librarys`.
  controllers: () => [
    defineScenarioController({ model: Library, path: 'libraries' })
  ]
})
