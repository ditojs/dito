import { defineTextFilter } from '@ditojs/objection'
import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Widget } from './models/Widget.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Widget },
  controllers: () => [
    defineScenarioController({
      model: Widget,
      path: 'widgets',
      // The scopes of the view's buttons. `$default` is no scope of the
      // model, so that its button lists all widgets:
      allowScope: ['$default', 'published', 'unpublished'],
      // The filter of the views' search field:
      filters: { search: defineTextFilter(['name']) }
    })
  ],
  beforeEach: async () => {
    await Widget.query().insert([
      { name: 'Alpha', published: true },
      { name: 'Beta', published: false }
    ])
  }
})
