import { test, expect } from '../fixtures.js'
import { getCase } from '../cases/index.js'
import { date } from '../../../utils/drivers/date.js'

// Time field behavior beyond value round-trips, using the cases' views.

test.describe('time field', () => {
  test('tabs through its parts, not the lists of its open panel', async ({
    page,
    url
  }) => {
    const entry = getCase('time', 'shows a stored time in local time')
    await page.goto(`${url}/admin/${entry.path}`)
    const field = date.getElement(page, entry)
    await field.getByRole('spinbutton').first().click()
    await expect(page.getByRole('listbox', { name: 'Hour' })).toBeVisible()
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      await expect(page.locator('[role="listbox"]:focus')).toHaveCount(0)
    }
  })
})
