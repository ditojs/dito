import { z } from 'zod'
import { defineAction } from '@ditojs/server'
import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Page } from './models/Page.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Page },
  controllers: () => [
    defineScenarioController({
      model: Page,
      path: 'pages',
      graph: true,
      actions: {
        // Stores the order of the pages that the order button sends.
        'post order': defineAction({
          data: z.array(z.looseObject({})),
          handler: ({ database, data }) => Page.query(database).patchGraph(data)
        })
      },
      // The child pages are loaded through their own resource, the relation of
      // the page.
      relations: {
        childPages: {
          find: { orderBy: { order: 'asc' } },
          actions: { 'get': true, 'get :id': true }
        }
      }
    })
  ]
})
