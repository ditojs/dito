import { test, expect } from '../fixtures.js'
import { seedProjects, openProject, expectScreenshot } from '../scenes.js'
import { Project } from '../models/Project.js'

// Screenshots of the admin's styling, compared against the baselines in
// `__screenshots__`. They run in the browser of the Playwright Docker image,
// so that they render the same everywhere, see `pnpm -C tests screenshots`.

test.describe('screenshots', () => {
  // 'Legacy' isn't among the options anymore.
  test.beforeEach(() =>
    seedProjects({ tags: ['Design', 'Frontend', 'Legacy'] })
  )

  test('list', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects`)
    // Two projects per page, with the scopes and the filter above them.
    await expect(page.getByText('Website Relaunch')).toBeVisible()
    await expectScreenshot(page, 'list.png')
  })

  test('form', async ({ page, url }) => {
    await openProject(page, url)
    await expectScreenshot(page, 'form.png')
  })

  test('form with editors and sections', async ({ page, url }) => {
    await openProject(page, url, 'Details')
    await expect(page.getByText('all teams')).toBeVisible()
    await expectScreenshot(page, 'form-details.png')
  })

  test('row with a section without a label', async ({ page, url }) => {
    await Project.query()
      .findById(2)
      .patch({
        approved: true,
        approval: { approver: 'Grace', approvedOn: '2026-05-14' }
      })
    await page.goto(`${url}/admin/projects/2`)
    await page.getByRole('tab', { name: 'Details', exact: true }).click()
    const approver = page.getByLabel('Approver', { exact: true })
    await expect(approver).toHaveValue('Grace')
    await approver.scrollIntoViewIfNeeded()
    await expectScreenshot(page, 'form-section-row.png')
  })

  test('form with lists and trees', async ({ page, url }) => {
    await openProject(page, url, 'Planning')
    await expect(page.getByText('Interviews')).toBeVisible()
    await expectScreenshot(page, 'form-planning.png')
  })

  test('tree items with their buttons', async ({ page, url }) => {
    await openProject(page, url, 'Planning')
    await page
      .locator('.dito-tree-item__header')
      .filter({ hasText: 'Research' })
      .hover()
    await expect(
      page.getByRole('button', { name: 'Remove' }).first()
    ).toBeVisible()
    await expectScreenshot(page, 'tree-hover.png')
  })

  // With a clipboard in the header, compact rows and an inlined object:
  test('nested form', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/1/planning/milestones/0`)
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
      'Design'
    )
    await expect(page.locator('.dito-clipboard--header')).toBeVisible()
    await expect(page.getByLabel('Reviewer', { exact: true })).toHaveValue(
      'Grace'
    )
    await expectScreenshot(page, 'form-nested.png')
  })

  // The clipboards of inlined objects, in the row of their label, or next to
  // their remove button without one:
  test('inlined objects with clipboards', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/1/planning/milestones/0`)
    const objects = page.locator('.dito-object')
    await expect(objects).toHaveCount(3)
    await expect(page.getByLabel('Approver', { exact: true })).toHaveValue(
      'Ada'
    )
    await objects.nth(1).scrollIntoViewIfNeeded()
    const review = (await page
      .getByText('Review', { exact: true })
      .boundingBox())!
    const approval = (await objects.nth(1).boundingBox())!
    await expectScreenshot(page, 'objects-clipboard.png', {
      clip: {
        x: approval.x - 8,
        y: review.y - 8,
        width: approval.width + 16,
        height: approval.y + approval.height - review.y + 16
      }
    })
  })

  // Collapsible objects toggle on their label, which holds their buttons:
  test('collapsible inlined object', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/1/planning/milestones/0`)
    const signer = page.getByLabel('Signer', { exact: true })
    await expect(signer).toHaveValue('Alan')
    const container = page
      .locator('.dito-container')
      .filter({ has: page.locator('.dito-object') })
      .last()
    await container.scrollIntoViewIfNeeded()
    await expectScreenshot(page, 'object-collapsible.png', {
      clip: (await container.boundingBox())!
    })
    const object = container.locator('.dito-object')
    const getPaddingLeft = () =>
      object.evaluate(element => getComputedStyle(element).paddingLeft)
    const paddingLeft = await getPaddingLeft()
    await page.getByRole('button', { name: 'Sign-off', exact: true }).click()
    await expect(signer).toHaveCount(0)
    // Only the height of the frame closes, so that its content keeps its width
    // while it opens again:
    expect(await getPaddingLeft()).toBe(paddingLeft)
    // Without a frame below, the label keeps no gap for its buttons, so that
    // collapsed objects stack evenly, with buttons or without:
    const label = container.locator(':scope > .dito-label')
    expect(await label.evaluate(el => getComputedStyle(el).marginBottom)).toBe(
      '0px'
    )
    await expectScreenshot(page, 'object-collapsed.png', {
      clip: (await container.boundingBox())!
    })
  })

  // The buttons of an object in the row of its label end in line with the
  // clipboard in the header of a section below it:
  test('object and section with clipboards', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/1/planning/milestones/0`)
    await expect(page.getByLabel('Signer', { exact: true })).toHaveValue(
      'Alan'
    )
    const containers = page.locator('.dito-container')
    const object = containers
      .filter({ has: page.locator('.dito-object') })
      .last()
    const section = containers
      .filter({ has: page.locator('.dito-section') })
      .last()
    await section.scrollIntoViewIfNeeded()
    // Inlined forms show the buttons in their header only on hover:
    await section.hover()
    const objectButtons = (await object
      .locator('.dito-label-buttons')
      .boundingBox())!
    const sectionClipboard = (await section
      .locator('.dito-clipboard')
      .boundingBox())!
    expect(objectButtons.x + objectButtons.width).toBe(
      sectionClipboard.x + sectionClipboard.width
    )
    const top = (await object.boundingBox())!
    const bottom = (await section.boundingBox())!
    await expectScreenshot(page, 'object-section-clipboards.png', {
      clip: {
        x: top.x,
        y: top.y,
        width: top.width,
        height: bottom.y + bottom.height - top.y
      }
    })
  })

  test('nested form of a new item', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/1/planning/milestones/create`)
    await expect(page.getByLabel('Title', { exact: true })).toBeVisible()
    await expectScreenshot(page, 'form-nested-create.png')
  })

  test('empty tree with forms', async ({ page, url }) => {
    await page.goto(`${url}/admin/projects/2/planning`)
    await expect(page.getByText('Phases', { exact: true })).toBeVisible()
    await expectScreenshot(page, 'tree-empty.png')
  })

  test('validation errors', async ({ page, url }) => {
    await openProject(page, url)
    await page.getByLabel('Name', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    // The errors are displayed as tooltips, see `DitoErrors`.
    await expect(page.locator('.dito-errors')).toContainText(/required/)
    await expectScreenshot(page, 'form-errors.png')
  })

  test('rows and tree items with errors', async ({ page, url }) => {
    await Project.query()
      .findById(1)
      .patch({
        milestones: [
          { title: 'Design', due: '2026-06-01' },
          { title: '', due: '2026-09-01' }
        ],
        phases: [
          { name: 'Research', tasks: [{ name: 'Interviews' }, { name: '' }] },
          { name: 'Build', tasks: [{ name: 'Prototype' }] }
        ]
      })
    await openProject(page, url)
    // The first error is in the form itself, so the nested forms stay closed:
    await page.getByLabel('Name', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('.dito-errors')).toContainText(/required/)
    await page.getByRole('tab', { name: 'Planning', exact: true }).click()
    await expect(page.locator('.dito-table__row--error')).toHaveCount(1)
    // The notification of the failed save times out after about 2s, which the
    // screenshot would race:
    await expect(
      page.locator('.dito-notification', { hasText: 'Validation Errors' })
    ).toBeHidden()
    await expectScreenshot(page, 'rows-errors.png')
  })

  test('multiselect', async ({ page, url }) => {
    await openProject(page, url)
    await page.getByRole('combobox', { name: 'Tags' }).click()
    await expect(page.getByRole('option', { name: 'Research' })).toBeVisible()
    await expectScreenshot(page, 'multiselect.png')
  })

  test('color picker', async ({ page, url }) => {
    await openProject(page, url)
    await page.getByRole('button', { name: 'Choose color' }).click()
    await expect(
      page.getByRole('dialog', { name: 'Choose color' })
    ).toBeVisible()
    await expectScreenshot(page, 'color-picker.png')
  })

  test('dialog', async ({ page, url }) => {
    await openProject(page, url)
    await page.getByRole('button', { name: 'Open Dialog' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expectScreenshot(page, 'dialog.png')
    const message = dialog.getByLabel('Message', { exact: true })
    await message.fill('Hello')
    await message.hover()
    await expect(dialog.getByRole('button', { name: 'Clear' })).toBeVisible()
    await expectScreenshot(page, 'dialog-clear.png')
  })
})
