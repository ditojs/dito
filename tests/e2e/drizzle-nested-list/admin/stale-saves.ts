import { eq } from 'drizzle-orm'
import { test, expect, getWidget, insertWidget } from '../fixtures.js'
import { widgets } from '../models/schema.js'
import { DitoListView, DitoForm } from '../../../utils/pages.js'

test.describe('drizzle stale saves', () => {
  test('refuses to save a widget that changed since', async ({
    page,
    url,
    app
  }) => {
    const widget = await insertWidget(app, 'Widget A')
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await expect(form.getField('Name')).toHaveValue('Widget A')

    // Another editor saves the widget after the form loaded it, which counts
    // up its version, as the saves of the model do:
    await app.adapter.db
      .update(widgets)
      .set({ name: 'Widget C', revision: widget.revision + 1 })
      .where(eq(widgets.id, widget.id))

    await form.getField('Name').fill('Widget B')
    const request = page.waitForRequest(request => request.method() === 'PATCH')
    await form.save()
    expect((await request).headers()['dito-record-version']).toBe('0')
    await expect(
      form.getNotification({ error: true, hasText: 'changed since' })
    ).toBeVisible()
    expect((await getWidget(app, widget.id)).name).toBe('Widget C')
  })

  test('refuses the second of two saves of the same widget', async ({
    page,
    url,
    app
  }) => {
    const widget = await insertWidget(app, 'Widget A')
    const other = await page.context().newPage()
    const forms = [new DitoForm(page), new DitoForm(other)]
    for (const [index, current] of [page, other].entries()) {
      await current.goto(`${url}/admin/widgets/${widget.id}`)
      await expect(forms[index].getField('Name')).toHaveValue('Widget A')
      await forms[index].getField('Name').fill(`Widget ${index ? 'C' : 'B'}`)
    }

    const saved = page.waitForResponse(
      response => response.request().method() === 'PATCH'
    )
    await forms[0].save()
    expect((await saved).status()).toBe(200)

    const refused = other.waitForResponse(
      response => response.request().method() === 'PATCH'
    )
    await forms[1].save()
    const response = await refused
    expect(response.request().headers()['dito-record-version']).toBe('0')
    expect(response.status()).toBe(412)
    await expect(
      forms[1].getNotification({ error: true, hasText: 'changed since' })
    ).toBeVisible()
    expect((await getWidget(app, widget.id)).name).toBe('Widget B')
  })

  test('requires the version for deltas', async ({ page, url, app }) => {
    const widget = await insertWidget(app, 'Widget A')
    const patch = (headers: Record<string, string> = {}) =>
      page.request.patch(`${url}/api/widgets/${widget.id}`, {
        data: { '#delta': true, 'name': 'Widget B' },
        headers
      })
    expect((await patch()).status()).toBe(428)
    const response = await patch({ 'Dito-Record-Version': '0' })
    expect(response.status()).toBe(200)
    expect(response.headers()['dito-record-version']).toBe('1')
    expect((await patch({ 'Dito-Record-Version': '0' })).status()).toBe(412)
    expect((await getWidget(app, widget.id)).name).toBe('Widget B')
  })
})
