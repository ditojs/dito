import { test, expect } from '../fixtures.js'
import { seedProjects, openProject } from '../scenes.js'

test.describe('tabs', () => {
  test.beforeEach(() => seedProjects())

  test('paste the copy of a tab only into its fields', async ({
    page,
    url
  }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await openProject(page, url, 'Details')
    await page.getByRole('button', { name: `Copy 'Details'` }).click()
    const reviewer = page.getByLabel('Reviewer', { exact: true })
    await reviewer.fill('Alan')
    await page.getByRole('tab', { name: 'Main', exact: true }).click()
    const name = page.getByLabel('Name', { exact: true })
    await name.fill('Website Redesign')
    // Tabs without a clipboard keep the room of its buttons:
    await expect(
      page.getByRole('button', { name: `Paste 'Details'` })
    ).toBeHidden()
    await page.getByRole('tab', { name: 'Details', exact: true }).click()
    await page.getByRole('button', { name: `Paste 'Details'` }).click()
    await expect(reviewer).toHaveValue('Grace')
    await page.getByRole('tab', { name: 'Main', exact: true }).click()
    await expect(name).toHaveValue('Website Redesign')
  })
})
