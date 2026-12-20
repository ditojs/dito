import { test, expect } from '../fixtures.js'
import {
  DitoListView,
  DitoForm
} from '../../../utils/pages.js'
import { getConfirmDialog } from '../../../utils/dialogs.js'
import { widgets } from '../models/Widget.js'

test.describe('drizzle crud', () => {
  test('create, edit, delete round-trip', async ({ page, url }) => {
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)

    // Navigate. The Create button is a stable readiness signal — it's
    // always rendered when the list view is mounted, regardless of row
    // count. The empty table itself can register as "hidden" (zero
    // height), so we don't assert on it directly.
    await list.navigate('/widgets')
    await expect(
      page.getByRole('button', { name: 'Create', exact: true })
    ).toBeVisible()

    // Create — submit closes the form automatically (Dito's submit-button
    // schema defaults to closeForm: true), so we don't call clickButton
    // ('Close') after Create/Save.
    await list.list.create()
    await form.fill('Name', 'A')
    await form.create()
    await expect(list.list.getRow('A')).toBeVisible()

    // Edit.
    await list.list.edit('A')
    await form.fill('Name', 'B')
    await form.save()
    await expect(list.list.getRow('B')).toBeVisible()
    await expect(list.list.getRow('A')).not.toBeVisible()

    // Delete.
    await list.list.delete('B')
    await expect(list.list.getRow('B')).not.toBeVisible()
  })

  test('confirm deletions with Enter', async ({ page, url, app }) => {
    await app.adapter.db.insert(widgets).values({ name: 'A' })
    const list = new DitoListView(page, url, 'Widget')
    await list.navigate('/widgets')
    const row = list.list.getRow('A')
    await row.hover()
    await row.getByRole('button', { name: 'Delete' }).click()
    // The dialog focuses its submit button, also in confirmations:
    const dialog = getConfirmDialog(page)
    await expect(
      dialog.getByRole('button', { name: 'Delete', exact: true })
    ).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(row).not.toBeVisible()
  })
})
