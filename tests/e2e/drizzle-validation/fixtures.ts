import { defineDrizzleScenario } from '../../utils/fixture-app.js'
import { ddl, Widget } from './models/Widget.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Widget },
  ddl
})
