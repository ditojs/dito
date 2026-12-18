import type { ModelProperties, ModelRelations } from '@ditojs/objection'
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
}
