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
          body: z.array(z.looseObject({})),
          handler: ({ database, body }) => Page.query(database).patchGraph(body)
        })
      },
      // The child pages are loaded through their own resource, the relation of
      // the page.
      relations: {
        childPages: {
          actions: { 'get': true, 'get :id': true }
        }
      }
    })
  ]
})
