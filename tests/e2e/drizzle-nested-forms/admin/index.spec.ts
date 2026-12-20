import type { Page } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { test, expect } from '../fixtures.js'
import { albums, type Album } from '../models/Album.js'
import type { DrizzleTestApp } from '../../../utils/app.js'
import { DitoForm } from '../../../utils/pages.js'

async function openAlbum(
  page: Page,
  url: string,
  app: DrizzleTestApp,
  album: Partial<Album>
) {
  const [{ id }] = await app.adapter.db
    .insert(albums)
    .values({ title: 'Album', ...album })
    .returning()
  await page.goto(`${url}/admin/albums/${id}`)
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
    album.title ?? 'Album'
  )
  return id
}

/** The innermost form, e.g. a nested form. */
function getForm(page: Page) {
  return page.locator('.dito-form').last()
}

async function getStoredAlbum(app: DrizzleTestApp, id: number) {
  const [album] = await app.adapter.db
    .select()
    .from(albums)
    .where(eq(albums.id, id))
  return album
}

test.describe('drizzle nested forms', () => {
  test('stores data set on transient forms', async ({ page, url, app }) => {
    const id = await openAlbum(page, url, app, {
      tracks: [{ title: 'Intro' }]
    })
    await page
      .getByRole('region', { name: 'Tracks', exact: true })
      .getByRole('link', { name: 'Edit' })
      .click()
    await getForm(page).getByRole('button', { name: 'Fill Length' }).click()
    await expect(
      getForm(page).getByLabel('Length', { exact: true })
    ).toHaveValue(
      '3:30'
    )
    await getForm(page)
      .getByRole('button', { name: 'Apply', exact: true })
      .click()
    await expect(page).toHaveURL(new RegExp(`/albums/${id}$`))
    await new DitoForm(page).save()
    expect((await getStoredAlbum(app, id))?.tracks).toEqual([
      { title: 'Intro', length: '3:30' }
    ])
  })

  test('discards data set on transient forms when cancelled', async ({
    page,
    url,
    app
  }) => {
    // `resetItem()` on transient forms resets their draft, which only reaches
    // the parent once it's applied, and isn't an edit.
    const id = await openAlbum(page, url, app, {
      tracks: [{ title: 'Intro' }]
    })
    await page
      .getByRole('region', { name: 'Tracks', exact: true })
      .getByRole('link', { name: 'Edit' })
      .click()
    await getForm(page).getByRole('button', { name: 'Fill Length' }).click()
    await expect(
      getForm(page).getByLabel('Length', { exact: true })
    ).toHaveValue('3:30')
    await getForm(page)
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await expect(page).toHaveURL(new RegExp(`/albums/${id}$`))
    await getForm(page).getByLabel('Title', { exact: true }).fill('Changed')
    await new DitoForm(page).save()
    expect((await getStoredAlbum(app, id))?.tracks).toEqual([
      { title: 'Intro', length: null }
    ])
  })

  test('stores items edited in nested forms of panels', async ({
    page,
    url,
    app
  }) => {
    const id = await openAlbum(page, url, app, {
      credits: [{ name: 'Ada', role: 'Producer' }]
    })
    const panel = page.getByRole('region', { name: 'Credits', exact: true })
    await panel.getByRole('link', { name: 'Edit' }).click()
    await getForm(page).getByLabel('Role', { exact: true }).fill('Engineer')
    await getForm(page)
      .getByRole('button', { name: 'Apply', exact: true })
      .click()
    await expect(page).toHaveURL(new RegExp(`/albums/${id}$`))
    await new DitoForm(page).save()
    expect((await getStoredAlbum(app, id))?.credits).toEqual([
      { name: 'Ada', role: 'Engineer' }
    ])
  })
})
