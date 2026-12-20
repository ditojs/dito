import { eq } from 'drizzle-orm'
import {
  defineDrizzleScenario,
  defineDrizzleScenarioController
} from '../../utils/fixture-app.js'
import type { DrizzleTestApp } from '../../utils/app.js'
import { ddl, Tag, tags, Widget, widgets, widgetTags } from './models/schema.js'

export { expect } from '@playwright/test'

export const test = defineDrizzleScenario({
  dirname: import.meta.dirname,
  models: { Widget, Tag },
  ddl,
  controllers: ({ app }) => [
    defineDrizzleScenarioController({
      model: Widget,
      path: 'widgets',
      // Load the tags with every query, so GETs re-hydrate the relation.
      // `graph: true` writes `tags: [...]` in the body through to the join
      // table.
      find: { with: { tags: true } },
      graph: true
    })
  ],
  beforeEach: async app => {
    await app.adapter.db
      .insert(tags)
      .values([{ name: 'tag-1' }, { name: 'tag-2' }, { name: 'tag-3' }])
  }
})

/** Inserts a widget with new tags, as `insertGraph()` does in Objection. */
export async function insertWidget(
  app: DrizzleTestApp,
  values: typeof widgets.$inferInsert,
  tagNames: string[] = []
) {
  const { db } = app.adapter
  const [widget] = await db.insert(widgets).values(values).returning()
  if (tagNames.length) {
    const inserted = await db
      .insert(tags)
      .values(tagNames.map(name => ({ name })))
      .returning()
    await db
      .insert(widgetTags)
      .values(inserted.map(tag => ({ widgetId: widget.id, tagId: tag.id })))
  }
  return widget
}

export async function findWidget(app: DrizzleTestApp, name: string) {
  const [widget] = await app.adapter.db
    .select()
    .from(widgets)
    .where(eq(widgets.name, name))
  return widget
}

/** The names of the tags of a widget, in the order of their links. */
export async function getTagNames(app: DrizzleTestApp, id: number) {
  const rows = await app.adapter.db
    .select({ name: tags.name })
    .from(widgetTags)
    .innerJoin(tags, eq(tags.id, widgetTags.tagId))
    .where(eq(widgetTags.widgetId, id))
    .orderBy(widgetTags.id)
  return rows.map(({ name }) => name)
}
