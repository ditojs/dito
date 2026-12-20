import { asc, eq } from 'drizzle-orm'
import {
  defineDrizzleScenario,
  defineDrizzleScenarioController
} from '../../utils/fixture-app.js'
import type { DrizzleTestApp } from '../../utils/app.js'
import { ddl, Item, items, Widget, widgets } from './models/schema.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Widget, Item },
  ddl,
  controllers: ({ app }) => [
    defineDrizzleScenarioController({
      model: Widget,
      path: 'widgets',
      find: {
        with: { items: { orderBy: { order: 'asc', id: 'asc' } } }
      },
      graph: true,
      // Forms save only their delta against the loaded widget:
      delta: true
    })
  ]
})

type Item = typeof items.$inferSelect

/** Inserts a widget with its items, as `insertGraph()` does in Objection. */
export async function insertWidget(
  app: DrizzleTestApp,
  name: string,
  values: Omit<typeof items.$inferInsert, 'widgetId'>[] = []
) {
  const { db } = app.adapter
  const [widget] = await db.insert(widgets).values({ name }).returning()
  const inserted: Item[] = values.length
    ? await db
        .insert(items)
        .values(values.map(item => ({ ...item, widgetId: widget.id })))
        .returning()
    : []
  return { ...widget, items: inserted }
}

export async function getWidget(app: DrizzleTestApp, id: number) {
  const [widget] = await app.adapter.db
    .select()
    .from(widgets)
    .where(eq(widgets.id, id))
  return widget
}

/** The items of a widget, in their order. */
export function getItems(app: DrizzleTestApp, id: number): Promise<Item[]> {
  return app.adapter.db
    .select()
    .from(items)
    .where(eq(items.widgetId, id))
    .orderBy(asc(items.order), asc(items.id))
}
