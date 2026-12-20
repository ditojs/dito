import { eq } from 'drizzle-orm'
import { test, expect } from '../fixtures.js'
import { items as itemTable, widgets } from '../models/schema.js'
import {
  DitoListView,
  DitoForm,
  DitoNestedList
} from '../../../utils/pages.js'

test.describe('drizzle route-refetch-race', () => {
  test('dirty form keeps its edits when its list reloads after a save', async ({
    page,
    url,
    app
  }) => {
    const { db } = app.adapter
    const [widget] = await db
      .insert(widgets)
      .values({ name: 'before' })
      .returning()
    await db
      .insert(itemTable)
      .values({ widgetId: widget.id, label: 'item-one' })

    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    const items = new DitoNestedList(page, 'Items')

    await list.navigate('/widgets')
    await list.list.edit('before')
    await items.edit(0)
    await form.fill('Label', 'item-two')

    // Hold the reload of the items that saving the item triggers, until the
    // widget is edited:
    let releaseReload!: () => void
    const isEdited = new Promise<void>(resolve => {
      releaseReload = resolve
    })
    let isReloadHeld = false
    await page.route(/\/api\/widgets\/\d+\/items(\?|$)/, async (route, req) => {
      if (req.method() === 'GET' && !isReloadHeld) {
        isReloadHeld = true
        await isEdited
      }
      await route.continue()
    })

    // The item form closes once saved, back to the widget form:
    await form.save()
    await expect(form.getField('Name')).toBeVisible()
    await form.fill('Name', 'after')
    const reloaded = page.waitForResponse(
      response => (
        /\/api\/widgets\/\d+\/items(\?|$)/.test(response.url()) &&
        response.request().method() === 'GET'
      )
    )
    releaseReload()
    await reloaded
    await expect(form.getField('Name')).toHaveValue('after')

    await form.save()
    const [saved] = await db
      .select()
      .from(widgets)
      .where(eq(widgets.id, widget.id))
    const savedItems = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.widgetId, widget.id))
    expect(saved?.name).toBe('after')
    expect(savedItems.map(item => item.label)).toEqual(['item-two'])
  })
})
