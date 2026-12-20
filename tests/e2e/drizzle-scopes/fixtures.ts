import { defineTextFilter } from '@ditojs/drizzle'
import { z } from 'zod'
import {
  defineDrizzleScenario,
  defineDrizzleScenarioController
} from '../../utils/fixture-app.js'
import { ddl, Widget, widgets } from './models/Widget.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Widget },
  ddl,
  controllers: ({ app }) => [
    defineDrizzleScenarioController({
      model: Widget,
      path: 'widgets',
      // The filters of the view's scopes and of its search field:
      filters: {
        published: z.boolean(),
        search: defineTextFilter(['name'])
      }
    })
  ],
  beforeEach: async app => {
    await app.adapter.db.insert(widgets).values([
      { name: 'Alpha', published: true },
      { name: 'Beta', published: false }
    ])
  }
})
