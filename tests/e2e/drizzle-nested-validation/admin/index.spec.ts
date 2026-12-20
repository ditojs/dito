import type { Locator, Page } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { test, expect } from '../fixtures.js'
import { books, type Book } from '../models/Book.js'
import type { DrizzleTestApp } from '../../../utils/app.js'
import { dismissConfirmDialog } from '../../../utils/dialogs.js'

// Server validation errors for nested data must be displayed on the field
// that holds the invalid value, wherever it is: in another tab, a collapsed
// section, a list row, or a nested form that needs to be opened first.

// Insert without validation, to store data that the server will reject when
// saved.
async function seedBook(app: DrizzleTestApp, data: Partial<Book>) {
  const [book] = await app.adapter.db
    .insert(books)
    .values({
      title: 'Book',
      edition: 'First',
      publisher: 'Publisher',
      meta: {},
      credits: { editor: 'Editor' },
      ...data
    })
    .returning()
  return book
}

async function getStoredTitle(app: DrizzleTestApp, book: Book) {
  const [stored] = await app.adapter.db
    .select()
    .from(books)
    .where(eq(books.id, book.id))
  return stored?.title
}

async function openBook(page: Page, url: string, book: Book) {
  await page.goto(`${url}/admin/books/${book.id}`)
  await expect(getForm(page).getByLabel('Title', { exact: true })).toBeVisible()
}

/** Saves and expects the server to reject the data. */
async function saveInvalid(page: Page) {
  const response = page.waitForResponse(
    response => response.request().method() === 'PATCH'
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  expect((await response).status()).toBe(400)
}

/** The innermost form, e.g. a nested form opened to display an error. */
function getForm(page: Page) {
  return page.locator('.dito-form').last()
}

function clickFormButton(page: Page, name: string) {
  return getForm(page).getByRole('button', { name, exact: true }).click()
}

/**
 * The errors of the field with the given label. They're only present while
 * the field has errors, and are displayed through a tooltip.
 */
function getErrors(scope: Locator, label: string) {
  return scope
    .locator('.dito-container')
    .filter({ has: scope.page().getByLabel(label, { exact: true }) })
    .last()
    .locator('.dito-errors')
}

function getRows(scope: Locator, label: string) {
  return scope
    .getByRole('region', { name: label, exact: true })
    .locator(':scope > .dito-list__table > table > tbody > tr')
}

const message = /must match pattern/

test.describe('drizzle nested validation', () => {
  test('shows server errors on fields', async ({ page, url, app }) => {
    const book = await seedBook(app, { title: 'lower' })
    await openBook(page, url, book)
    await saveInvalid(page)
    await expect(getErrors(getForm(page), 'Title')).toContainText(message)
  })

  test('clears server errors on edit and saves corrected data', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { title: 'lower' })
    await openBook(page, url, book)
    await saveInvalid(page)
    const form = getForm(page)
    await expect(getErrors(form, 'Title')).toContainText(message)
    await form.getByLabel('Title', { exact: true }).fill('Upper')
    await expect(getErrors(form, 'Title')).toHaveCount(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(() => getStoredTitle(app, book))
      .toBe('Upper')
  })

  test('shows server errors on fields in other tabs', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { subtitle: 'lower' })
    await openBook(page, url, book)
    await saveInvalid(page)
    await expect(getErrors(getForm(page), 'Subtitle')).toContainText(message)
  })

  test('shows server errors on fields in collapsed sections', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { meta: { note: 'lower' } })
    await openBook(page, url, book)
    await saveInvalid(page)
    await expect(getErrors(getForm(page), 'Note')).toContainText(message)
  })

  test('shows server errors on fields of list rows', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      tags: [{ name: 'Valid' }, { name: 'lower' }]
    })
    await openBook(page, url, book)
    await saveInvalid(page)
    const rows = getRows(getForm(page), 'Tags')
    await expect(getErrors(rows.nth(1), 'Name')).toContainText(message)
    await expect(getErrors(rows.nth(0), 'Name')).toHaveCount(0)
  })

  test('shows server errors on fields of items in nested forms', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      chapters: [
        { title: 'Valid', summary: 'Text' },
        { title: 'lower', summary: 'Text' }
      ]
    })
    await openBook(page, url, book)
    await saveInvalid(page)
    // The nested form of the invalid item opens to display the error.
    await expect(page).toHaveURL(/\/chapters\/1$/)
    await expect(getErrors(getForm(page), 'Title')).toContainText(message)
  })

  test('shows server errors on fields of lists in nested forms', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      chapters: [
        {
          title: 'Valid',
          summary: 'Text',
          sections: [{ title: 'Valid' }, { title: 'lower' }]
        }
      ]
    })
    await openBook(page, url, book)
    await saveInvalid(page)
    await expect(page).toHaveURL(/\/chapters\/0$/)
    const rows = getRows(getForm(page), 'Sections')
    await expect(getErrors(rows.nth(1), 'Title')).toContainText(message)
  })

  test('shows server errors on fields of added items', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      chapters: [{ title: 'Valid', summary: 'Text' }]
    })
    await openBook(page, url, book)
    // Add a chapter that isn't stored yet, and has no id.
    const chapters = getForm(page).getByRole('region', {
      name: 'Chapters',
      exact: true
    })
    await chapters
      .getByRole('button', { name: /^(Create|Add) Chapter$/ })
      .click()
    await getForm(page).getByLabel('Title', { exact: true }).fill('lower')
    await getForm(page).getByLabel('Summary', { exact: true }).fill('Text')
    await clickFormButton(page, 'Add')
    await expect(page).toHaveURL(new RegExp(`/books/${book.id}/main$`))
    await saveInvalid(page)
    await expect(page).toHaveURL(/\/chapters\/1$/)
    await expect(getErrors(getForm(page), 'Title')).toContainText(message)
  })

  test('shows server errors on fields of tree list items', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      volumes: [{ title: 'Valid' }, { title: 'lower' }]
    })
    await openBook(page, url, book)
    await saveInvalid(page)
    // The form of the invalid item opens to display the error, in the tab of
    // the tree list.
    await expect(page).toHaveURL(/\/volumes\/1$/)
    await expect(getErrors(getForm(page), 'Volume Title')).toContainText(
      message
    )
  })

  test('shows server errors on fields of tree list children', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      volumes: [
        { title: 'Valid', parts: [{ title: 'Valid' }, { title: 'lower' }] }
      ]
    })
    await openBook(page, url, book)
    await saveInvalid(page)
    await expect(page).toHaveURL(/\/volumes\/0\/parts\/1$/)
    await expect(getErrors(getForm(page), 'Part Title')).toContainText(message)
  })

  test('validates fields of tree list items', async ({ page, url, app }) => {
    const book = await seedBook(app, { volumes: [{ title: null }] })
    await openBook(page, url, book)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page).toHaveURL(/\/volumes\/0$/)
    await expect(getErrors(getForm(page), 'Volume Title')).toContainText(
      /required/
    )
  })

  test('validates fields of items in nested forms', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { chapters: [{ title: 'Valid' }] })
    await openBook(page, url, book)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page).toHaveURL(/\/chapters\/0$/)
    await expect(getErrors(getForm(page), 'Summary')).toContainText(
      /required/
    )
  })

  test('clears errors of values that change through code', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { edition: null })
    await openBook(page, url, book)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const form = getForm(page)
    await expect(getErrors(form, 'Edition')).toContainText(/required/)
    await clickFormButton(page, 'Fill Edition')
    await expect(getErrors(form, 'Edition')).toHaveCount(0)
  })

  test('validates fields in other tabs', async ({ page, url, app }) => {
    const book = await seedBook(app, { edition: null })
    await openBook(page, url, book)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(getErrors(getForm(page), 'Edition')).toContainText(/required/)
  })

  test('validates fields in collapsed unnested sections', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { publisher: null })
    await openBook(page, url, book)
    const form = getForm(page)
    // The section doesn't add its name to the data path, so it's found by
    // schema, and opens to display the error.
    await expect(form.getByLabel('Publisher', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(getErrors(form, 'Publisher')).toContainText(/required/)
    await expect(form.getByLabel('Publisher', { exact: true })).toBeFocused()
  })

  test('validates fields created by components callbacks', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, { credits: {} })
    await openBook(page, url, book)
    const form = getForm(page)
    await expect(form.getByLabel('Editor', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(getErrors(form, 'Editor')).toContainText(/required/)
  })

  test('names create buttons by their text', async ({ page, url, app }) => {
    const book = await seedBook(app, {})
    await openBook(page, url, book)
    const button = getForm(page)
      .getByRole('region', { name: 'Tags', exact: true })
      .locator('button.dito-create-button')
    // The accessible name matches the text, so that screen readers announce
    // what is displayed.
    await expect(button).toHaveText('Tag the Book')
    await expect(button).toHaveAccessibleName('Tag the Book')
  })

  test('marks forms dirty when applying nested forms', async ({
    page,
    url,
    app
  }) => {
    const book = await seedBook(app, {
      chapters: [{ title: 'Valid', summary: 'Text' }]
    })
    await openBook(page, url, book)
    await getRows(getForm(page), 'Chapters')
      .first()
      .getByRole('link', { name: 'Edit' })
      .click()
    await getForm(page).getByLabel('Title', { exact: true }).fill('Changed')
    await clickFormButton(page, 'Apply')
    // Applying closes the nested form without asking for confirmation, as
    // its changes were applied to the parent's data, which makes the parent
    // form dirty: Leaving it asks for confirmation.
    await expect(page).toHaveURL(new RegExp(`/books/${book.id}/main$`))
    await clickFormButton(page, 'Cancel')
    await dismissConfirmDialog(page, 'You have unsaved changes')
    await expect(page).toHaveURL(new RegExp(`/books/${book.id}/main$`))
  })

  test.describe('two lists of the same data in two tabs', () => {
    // See `bookOutlines` in `views.ts`: The lists edit the same chapters with
    // different forms, and only the one in the Content tab displays `title`.

    async function openBookOutline(page: Page, url: string, book: Book) {
      await page.goto(`${url}/admin/book-outlines/${book.id}`)
      await expect(getTab(page, 'Outline')).toBeVisible()
    }

    function getTab(page: Page, label: string) {
      return page.getByRole('tab', { name: label, exact: true })
    }

    function getTabPanel(page: Page, label: string) {
      return page.getByRole('tabpanel', { name: label, exact: true })
    }

    test('shows server errors in the view that can display them', async ({
      page,
      url,
      app
    }) => {
      const book = await seedBook(app, {
        chapters: [{ title: 'lower', summary: 'Text' }]
      })
      await openBookOutline(page, url, book)
      await saveInvalid(page)
      // The Content tab is selected to display the error.
      await expect(page).toHaveURL(/\/content$/)
      const content = getTabPanel(page, 'Content')
      await expect(getErrors(content, 'Title')).toContainText(message)
      await getTab(page, 'Outline').click()
      const outline = getTabPanel(page, 'Outline')
      await expect(outline.getByLabel('Summary', { exact: true })).toBeVisible()
      await expect(outline.locator('.dito-errors')).toHaveCount(0)
    })

    test('shows errors in all views that can display them', async ({
      page,
      url,
      app
    }) => {
      const book = await seedBook(app, { chapters: [{ title: 'Valid' }] })
      await openBookOutline(page, url, book)
      await getTab(page, 'Content').click()
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      // The Outline tab comes first, so it's selected to display the error.
      await expect(page).toHaveURL(/\/outline$/)
      await expect(getErrors(getTabPanel(page, 'Outline'), 'Summary'))
        .toContainText(/required/)
      await getTab(page, 'Content').click()
      await expect(getErrors(getTabPanel(page, 'Content'), 'Summary'))
        .toContainText(/required/)
    })
  })

  test.describe('two trees of the same data in two tabs', () => {
    // See `bookVolumes` in `views.ts`: The trees edit the same volumes with
    // different forms, and only the one in the Content tab displays `title`.

    function getTab(page: Page, label: string) {
      return page.getByRole('tab', { name: label, exact: true })
    }

    function getTabPanel(page: Page, label: string) {
      return page.getByRole('tabpanel', { name: label, exact: true })
    }

    // The buttons of tree items only show while hovering them.
    async function editVolume(panel: Locator, label: string) {
      const header = panel
        .locator('.dito-tree-item__header')
        .filter({ hasText: label })
      await header.hover()
      await header.getByRole('link', { name: 'Edit' }).click()
    }

    test('leaves the form of a tree when another tab is selected', async ({
      page,
      url,
      app
    }) => {
      const book = await seedBook(app, { volumes: [{ title: 'Valid' }] })
      await page.goto(`${url}/admin/book-volumes/${book.id}`)
      await getTab(page, 'Content').click()
      await editVolume(getTabPanel(page, 'Content'), 'Valid')
      await expect(page).toHaveURL(/\/content\/volumes\/0$/)
      await getTab(page, 'Outline').click()
      // The route names the selected tab, without the form of the item.
      await expect(page).toHaveURL(/\/outline$/)
      await expect(page.locator('.dito-trail')).not.toContainText('Edit Volume')
      // Editing in the selected tab stays there.
      const outline = getTabPanel(page, 'Outline')
      await editVolume(outline, 'Valid')
      await expect(page).toHaveURL(/\/outline\/volumes\/0$/)
      await outline.getByLabel('Volume Note', { exact: true }).fill('Note')
      await expect(getTab(page, 'Outline')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page).toHaveURL(/\/outline\/volumes\/0$/)
    })

    test('shows server errors in the tab of a form left for another tab', async ({
      page,
      url,
      app
    }) => {
      const book = await seedBook(app, { volumes: [{ title: 'Valid' }] })
      await page.goto(`${url}/admin/book-volumes/${book.id}`)
      await getTab(page, 'Content').click()
      const content = getTabPanel(page, 'Content')
      await editVolume(content, 'Valid')
      await expect(page).toHaveURL(/\/content\/volumes\/0$/)
      await content.getByLabel('Volume Title', { exact: true }).fill('lower')
      // Select another tab, which leaves the form of the item.
      await getTab(page, 'Outline').click()
      await saveInvalid(page)
      // The Content tab is selected again to display the error in the form.
      await expect(getTab(page, 'Content')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(getErrors(content, 'Volume Title')).toContainText(message)
      await expect(getErrors(content, 'Volume Title')).toBeVisible()
    })

    test('shows server errors in the tab of the closed form that displays them', async ({
      page,
      url,
      app
    }) => {
      const book = await seedBook(app, { volumes: [{ title: 'Valid' }] })
      await page.goto(`${url}/admin/book-volumes/${book.id}`)
      await getTab(page, 'Content').click()
      const content = getTabPanel(page, 'Content')
      await editVolume(content, 'Valid')
      await content.getByLabel('Volume Title', { exact: true }).fill('lower')
      // Close the form of the item through the breadcrumb of the book's form.
      await page
        .locator('.dito-trail')
        .getByRole('link', { name: 'Edit', exact: true })
        .click()
      await expect(page).toHaveURL(/\/content$/)
      await getTab(page, 'Outline').click()
      await saveInvalid(page)
      await expect(page).toHaveURL(/\/content\/volumes\/0$/)
      await expect(getTab(page, 'Content')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(getErrors(content, 'Volume Title')).toBeVisible()
    })
  })
})
