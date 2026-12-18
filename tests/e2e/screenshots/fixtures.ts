import { defineTextFilter } from '@ditojs/objection'
import { z } from 'zod'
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
      // The filters of the views' scopes and of their search field:
      filters: {
        status: z.string(),
        search: defineTextFilter(['name'])
      }
    })
  ],
  api: { locale: 'en-CH' }
})
