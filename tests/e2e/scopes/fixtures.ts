import { defineTextFilter } from '@ditojs/objection'
import { z } from 'zod'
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
      // The filters of the view's scopes and of its search field:
      filters: {
        published: z.boolean(),
        search: defineTextFilter(['name'])
      }
    })
  ],
  beforeEach: async () => {
    await Widget.query().insert([
      { name: 'Alpha', published: true },
      { name: 'Beta', published: false }
    ])
  }
})
