import {
  defineDrizzleScenario,
  defineDrizzleScenarioController
} from '../../utils/fixture-app.js'
import { ddl, Item, Widget } from './models/schema.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Widget, Item },
  ddl,
  controllers: ({ app }) => [
    defineDrizzleScenarioController({
      model: Widget,
      path: 'widgets',
      // Load the items with every query, so GET /api/widgets/:id re-hydrates
      // the items relation, and save them with the widget.
      find: { with: { items: true } },
      graph: true,
      // Expose the items relation as a nested REST resource on widgets, so
      // that the items' sub-form saves at GET/PATCH /api/widgets/:id/items/:id
      // and the list reloads when the route returns to the widget's form.
      // Disable `graph` on the relation: a plain patch of the item is what we
      // want.
      relations: {
        items: {
          graph: false,
          actions: {
            'get': true,
            'post': true,
            'get :id': true,
            'patch :id': true,
            'delete :id': true
          }
        }
      }
    })
  ]
})
