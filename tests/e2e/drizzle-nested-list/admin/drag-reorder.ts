import { test, expect, getItems, insertWidget } from '../fixtures.js'
import {
  DitoListView,
  DitoForm,
  DitoNestedList
} from '../../../utils/pages.js'

test.describe('drizzle drag reorder', () => {
  test('drag persists across reload and to the database', async ({
    page,
    url,
    app
  }) => {
    // Seed a widget with two items in a known order.
    const widget = await insertWidget(app, 'Widget', [
      { label: 'A', order: 0 },
      { label: 'B', order: 1 }
    ])

    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    const items = new DitoNestedList(page, 'Items')

    await list.navigate('/widgets')
    await list.list.edit('Widget')

    // Sanity: items load in seeded order.
    await expect(items.rows).toHaveCount(2)
    await expect(items.rows.nth(0).getByLabel('Label')).toHaveValue('A')
    await expect(items.rows.nth(1).getByLabel('Label')).toHaveValue('B')

    // Adjacent swap. dragRow uses SortableJS's fallback drag, which
    // reliably swaps neighbours but skips swaps on multi-step drags.
    await items.dragRow(0, 1)
    await expect(items.rows.nth(0).getByLabel('Label')).toHaveValue('B')
    await expect(items.rows.nth(1).getByLabel('Label')).toHaveValue('A')

    await form.save()

    // Reload via the list and confirm the order persisted through the
    // controller's `find`, which orders its items.
    await list.navigate('/widgets')
    await list.list.edit('Widget')
    await expect(items.rows.nth(0).getByLabel('Label')).toHaveValue('B')
    await expect(items.rows.nth(1).getByLabel('Label')).toHaveValue('A')

    // DB shape: SortableMixin reassigns `order` to match array index, so
    // labels in `order` ASC must be [B, A].
    const persisted = await getItems(app, widget.id)
    expect(persisted.map(i => i.label)).toEqual(['B', 'A'])
  })
})
