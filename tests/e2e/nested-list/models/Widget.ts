import type {
  ModelProperties,
  ModelRelations,
  QueryBuilder
} from '@ditojs/objection'
import { Model } from '@ditojs/objection'
import { Item } from './Item.js'

export interface Widget {
  id: number
  name: string
  revision?: number
  items?: Item[]
}

export class Widget extends Model {
  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    // Saves of widgets that changed since they were loaded fail:
    revision: { type: 'integer', default: 0, version: true }
  }

  static override relations: ModelRelations = {
    items: {
      relation: 'hasMany',
      from: 'Widget.id',
      to: 'Item.widgetId',
      // `owner: true` tells Dito the parent fully owns the children, so a
      // graph save inserts/updates/deletes child rows with their data
      // (label, etc.) rather than treating incoming items as relate-by-id
      // references.
      owner: true,
      // Dito-specific: auto-applies `Item.scopes.ordered` whenever this
      // relation is fetched, so eager loads come back in `order` ASC
      // without callers having to remember the modifier name.
      scope: 'ordered'
    }
  }

  static override scopes = {
    // Eager-load items so the admin form re-hydrates the nested list on
    // edit reload. Applied as `^withItems` on the Widgets controller in
    // fixtures.ts so every query goes through this scope. The relation
    // itself defines `scope: 'ordered'`, so items come back ordered
    // automatically — no `(ordered)` modifier suffix needed here.
    withItems: (query: QueryBuilder<Widget>) => query.withGraphFetched('items')
  }
}
