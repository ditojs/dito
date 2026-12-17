import { defineTextFilter } from '@ditojs/objection'
import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Project } from './models/Project.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Project },
  controllers: () => [
    defineScenarioController({
      model: Project,
      path: 'projects',
      // The scopes of the views' buttons. `$default` is no scope of the
      // model, so that its button lists all projects:
      allowScope: ['$default', 'planned', 'active', 'done'],
      // The filter of the views' search field:
      filters: { search: defineTextFilter(['name']) }
    })
  ],
  api: { locale: 'en-CH' }
})
