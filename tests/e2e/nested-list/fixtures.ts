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
      // Forms save only their delta against the loaded widget:
      delta: true
    })
  ]
})
