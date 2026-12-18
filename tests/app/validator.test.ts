import type { ModelProperties, ModelRelations } from '@ditojs/objection'
import { z } from 'zod'
import { HttpError } from '@ditojs/server'
import { Model } from '@ditojs/objection'
import { createTestApp } from '../utils/app.js'
import { createTestDatabase } from '../utils/database.js'

// Sets up an app with `models` in a fresh database, and destroys it after
// `callback` has run:
async function withApp(
  options: Parameters<typeof createTestApp>[0],
  callback: () => Promise<void>
) {
  const app = createTestApp(options)
  await createTestDatabase(app)
  await app.setup()
  try {
    await callback()
  } finally {
    await app.adapter.knex.destroy()
  }
}

describe('Model validation — built-in keywords', () => {
  class Item extends Model {
    declare id: number
    declare name: string
    declare score: number

    static override properties: ModelProperties = {
      name: {
        type: 'string',
        required: true
      },
      score: {
        type: 'integer',
        range: [0, 100]
      }
    }
  }

  it('rejects score outside range', async () => {
    await withApp({ models: { Item } }, async () => {
      await expect(
        Item.query().insert({ name: 'test', score: 200 })
      ).rejects.toBeInstanceOf(HttpError)
    })
  })

  it('accepts score within range', async () => {
    await withApp({ models: { Item } }, async () => {
      expect(
        await Item.query().insert({ name: 'test', score: 50 })
      ).toMatchObject({ name: 'test', score: 50 })
    })
  })

  it('rejects missing required field', async () => {
    await withApp({ models: { Item } }, async () => {
      await expect(
        Item.query().insert({ score: 50 })
      ).rejects.toBeInstanceOf(HttpError)
    })
  })
})

describe('Model validation — formats of the app', () => {
  it('validates with a format of the app and its message', async () => {
    class Hash extends Model {
      declare id: number
      declare value: string

      static override properties: ModelProperties = {
        value: {
          type: 'string',
          format: 'sha1',
          required: true
        }
      }
    }

    const formats = {
      sha1: z.string().regex(/^[a-f0-9]{40}$/, 'must be in SHA-1 format')
    }
    await withApp({ models: { Hash }, formats }, async () => {
      const error = await Hash.query()
        .insert({ value: 'not-a-sha1' })
        .catch(error => error)
      expect(error).toBeInstanceOf(HttpError)
      expect(error.errors).toEqual({
        value: [
          { message: 'must be in SHA-1 format', keyword: 'invalid_format' }
        ]
      })
      const value = 'da39a3ee5e6b4b0d3255bfef95601890afd80709'
      expect(await Hash.query().insert({ value })).toMatchObject({ value })
    })
  })
})

describe('Model validation — the schema of the model', () => {
  it('validates graphs as a whole, with their relations', async () => {
    class Playlist extends Model {
      declare id: number
      declare title: string
      declare tracks: Track[]

      static override properties: ModelProperties = {
        title: { type: 'string', required: true }
      }

      static override relations: ModelRelations = {
        tracks: {
          relation: 'hasMany',
          from: 'Playlist.id',
          to: 'Track.playlistId'
        }
      }

      // Saves validate each record without its relations, graph validation
      // validates them together:
      static override schema = {
        validate({ data }: { data: Playlist }) {
          if (data.tracks && data.tracks.length === 0) {
            throw new Error('needs a track')
          }
        }
      }
    }

    class Track extends Model {
      declare id: number
      declare name: string

      static override properties: ModelProperties = {
        name: { type: 'string', required: true }
      }
    }

    await withApp({ models: { Playlist, Track } }, async () => {
      const playlist = await Playlist.query().insertGraph({
        title: 'Mix',
        tracks: [{ name: 'Intro' }]
      })
      await expect(playlist.$validateGraph()).resolves.toBe(playlist)
      const error = await Playlist.fromJson({ title: 'Mix', tracks: [] })
        .$validateGraph()
        .catch(error => error)
      expect(error).toBeInstanceOf(HttpError)
      expect(error.errors).toEqual({
        '': [{ message: 'needs a track', keyword: 'custom' }]
      })
    })
  })
})
