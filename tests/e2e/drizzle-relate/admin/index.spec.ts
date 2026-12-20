import type { Page } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { test, expect } from '../fixtures.js'
import { playlists, tracks as trackTable } from '../models/schema.js'
import type { DrizzleTestApp } from '../../../utils/app.js'
import { DitoForm, DitoNestedList } from '../../../utils/pages.js'

type Playlist = typeof playlists.$inferSelect
type Track = typeof trackTable.$inferInsert

// Selects with `relate: true` relate to the tracks of the edited playlist,
// through `options.dataPath`, see `views.ts`.

async function openPlaylist(page: Page, url: string, playlist: Playlist) {
  await page.goto(`${url}/admin/music/playlists/${playlist.id}`)
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible()
}

// Leaving a dirty form asks for confirmation, which Playwright dismisses, so
// the form stays open.
async function expectToLeaveWithoutConfirmation(page: Page) {
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(/\/playlists$/)
}

async function insertPlaylist(
  app: DrizzleTestApp,
  name: string,
  tracks: Omit<Track, 'playlistId'>[] = []
) {
  const { db } = app.adapter
  const [playlist] = await db.insert(playlists).values({ name }).returning()
  const insertedTracks = tracks.length
    ? await db
        .insert(trackTable)
        .values(tracks.map(track => ({ ...track, playlistId: playlist.id })))
        .returning()
    : []
  return { ...playlist, tracks: insertedTracks }
}

async function insertTrack(app: DrizzleTestApp, track: Track) {
  const [inserted] = await app.adapter.db
    .insert(trackTable)
    .values(track)
    .returning()
  return inserted
}

async function getNextTrackTitles(app: DrizzleTestApp, playlist: Playlist) {
  const tracks = await app.adapter.db
    .select()
    .from(trackTable)
    .where(eq(trackTable.playlistId, playlist.id))
  const titlesById = new Map(tracks.map(track => [track.id, track.title]))
  return Object.fromEntries(
    tracks.map(track => [
      track.title,
      titlesById.get(track.nextTrackId!) ?? null
    ])
  )
}

test.describe('drizzle relate', () => {
  test('relates to new items of the edited data', async ({
    page,
    url,
    app
  }) => {
    const playlist = await insertPlaylist(app, 'Mix')
    const form = new DitoForm(page)
    const tracks = new DitoNestedList(page, 'Tracks')
    await openPlaylist(page, url, playlist)
    await tracks.add()
    await tracks.rows
      .nth(0)
      .getByLabel('Title', { exact: true })
      .fill('Intro')
    await tracks.add()
    await tracks.rows
      .nth(1)
      .getByLabel('Title', { exact: true })
      .fill('Outro')
    // Both tracks are new, so neither has an id yet when it is selected.
    await tracks.rows
      .nth(0)
      .getByLabel('Next Track', { exact: true })
      .selectOption({ label: 'Outro' })
    await expect(
      tracks.rows.nth(0).getByLabel('Next Track Title', { exact: true })
    ).toHaveValue('Outro')
    await form.save()
    await expect
      .poll(() => getNextTrackTitles(app, playlist))
      .toEqual({ Intro: 'Outro', Outro: null })
  })

  test('replaces references with their options', async ({ page, url, app }) => {
    const playlist = await insertPlaylist(app, 'Mix')
    const outro = await insertTrack(app, {
      playlistId: playlist.id,
      title: 'Outro',
      order: 1
    })
    await insertTrack(app, {
      playlistId: playlist.id,
      title: 'Intro',
      order: 0,
      nextTrackId: outro.id
    })
    const form = new DitoForm(page)
    const tracks = new DitoNestedList(page, 'Tracks')
    await openPlaylist(page, url, playlist)
    // The server returns `nextTrack` as a reference, `{ id }`, see `find` of
    // the controller. Its title is only known once it is replaced with
    // its option.
    const intro = tracks.rows.nth(0)
    await expect(
      intro.getByLabel('Next Track', { exact: true }).locator('option:checked')
    ).toHaveText('Outro')
    await expect(
      intro.getByLabel('Next Track Title', { exact: true })
    ).toHaveValue('Outro')
    await intro.getByLabel('Title', { exact: true }).fill('Opening')
    await form.save()
    await expect
      .poll(() => getNextTrackTitles(app, playlist))
      .toEqual({ Opening: 'Outro', Outro: null })
  })

  test(`doesn't make forms dirty by replacing references`, async ({
    page,
    url,
    app
  }) => {
    const playlist = await insertPlaylist(app, 'Mix')
    const outro = await insertTrack(app, {
      playlistId: playlist.id,
      title: 'Outro',
      order: 1
    })
    await insertTrack(app, {
      playlistId: playlist.id,
      title: 'Intro',
      order: 0,
      nextTrackId: outro.id
    })
    await openPlaylist(page, url, playlist)
    const intro = new DitoNestedList(page, 'Tracks').rows.nth(0)
    await expect(
      intro.getByLabel('Next Track Title', { exact: true })
    ).toHaveValue('Outro')
    await expectToLeaveWithoutConfirmation(page)
  })

  test(`doesn't make forms dirty by numbering loaded items`, async ({
    page,
    url,
    app
  }) => {
    const playlist = await insertPlaylist(app, 'Mix')
    await app.adapter.db.insert(trackTable).values([
      { playlistId: playlist.id, title: 'Intro', order: null },
      { playlistId: playlist.id, title: 'Outro', order: null }
    ])
    await openPlaylist(page, url, playlist)
    await expect(new DitoNestedList(page, 'Tracks').rows).toHaveCount(2)
    await expectToLeaveWithoutConfirmation(page)
  })

  test('replaces forms with the forms of other views', async ({
    page,
    url,
    app
  }) => {
    // The playlist form is left while the track form is rendered, and must
    // not see the track form's schema, nor the track form its data.
    const playlist = await insertPlaylist(app, 'Mix', [
      { title: 'Intro', order: 0 }
    ])
    await openPlaylist(page, url, playlist)
    await page.getByRole('button', { name: 'Edit First Track' }).click()
    await expect(page).toHaveURL(
      new RegExp(`/library/tracks/${playlist.tracks[0].id}$`)
    )
    await expect(page.getByLabel('Initial', { exact: true })).toHaveValue('I')
  })

  test('numbers loaded items with the offset of their page', async ({
    page,
    url,
    app
  }) => {
    await insertPlaylist(
      app,
      'Mix',
      ['A', 'B', 'C', 'D'].map((title, index) => ({
        title,
        order: index * 5
      }))
    )
    await page.goto(`${url}/admin/library/tracks?page=1`)
    const rows = page.locator('.dito-table tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('C')
    await expect(rows.nth(0)).toContainText('2')
    await expect(rows.nth(1)).toContainText('D')
    await expect(rows.nth(1)).toContainText('3')
  })
})
