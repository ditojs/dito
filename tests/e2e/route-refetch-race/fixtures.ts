import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Item } from './models/Item.js'
import { Widget } from './models/Widget.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Widget, Item },
  controllers: () => [
    defineScenarioController({
      model: Widget,
      path: 'widgets',
      // `^withItems` forces the model's `withItems` scope on every query so
      // GET /api/widgets/:id re-hydrates the items relation. `graph: true`
      // switches PATCH/POST to the graph variants so `items: [...]` in the
      // body inserts/updates Item rows (combined with `owner: true` on the
      // relation).
      find: query => query.withScope('^withItems'),
      graph: true,
      // Expose the items relation as a nested REST resource on Widgets so
      // GET/PATCH /api/widgets/:id/items/:id work — the route nesting is what
      // lets SourceMixin's `from.path.startsWith(to.path)` watcher trigger
      // when cancelling back from a non-inlined item sub-form. Disable `graph`
      // on the relation: it inherits from Widgets, but a plain patch of the
      // item is what we want.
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
