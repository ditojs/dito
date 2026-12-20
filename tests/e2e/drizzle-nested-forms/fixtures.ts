import { defineDrizzleScenario } from '../../utils/fixture-app.js'
import { Album, ddl } from './models/Album.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Album },
  ddl
})
