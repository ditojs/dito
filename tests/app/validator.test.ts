import type { ModelProperties } from '@ditojs/objection'
import { ValidationError } from '@ditojs/app'
import { Model, Validator } from '@ditojs/objection'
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

describe('Validator — built-in keywords', () => {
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
      ).rejects.toBeInstanceOf(ValidationError)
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
      ).rejects.toBeInstanceOf(ValidationError)
    })
  })
})

describe('Validator — custom keywords', () => {
  it('validates with a custom keyword', async () => {
    const validator = new Validator({
      keywords: {
        evenOnly: {
          type: ['integer', 'number'],
          validate(_schema: boolean, value: number) {
            return value % 2 === 0
          }
        }
      }
    })

    class EvenItem extends Model {
      declare id: number
      declare value: number

      static override properties: ModelProperties = {
        value: {
          type: 'integer',
          evenOnly: true
        }
      }
    }

    await withApp({ models: { EvenItem }, validator }, async () => {
      await expect(
        EvenItem.query().insert({ value: 3 })
      ).rejects.toBeInstanceOf(ValidationError)
      expect(await EvenItem.query().insert({ value: 4 })).toMatchObject({
        value: 4
      })
    })
  })
})

describe('Validator — custom formats', () => {
  it('validates with a custom format', async () => {
    const validator = new Validator({
      formats: {
        'starts-with-hello': {
          type: 'string',
          validate: (value: string) => value.startsWith('hello')
        }
      }
    })

    class Greeting extends Model {
      declare id: number
      declare message: string

      static override properties: ModelProperties = {
        message: {
          type: 'string',
          format: 'starts-with-hello',
          required: true
        }
      }
    }

    await withApp({ models: { Greeting }, validator }, async () => {
      await expect(
        Greeting.query().insert({ message: 'goodbye world' })
      ).rejects.toBeInstanceOf(ValidationError)
      expect(
        await Greeting.query().insert({ message: 'hello world' })
      ).toMatchObject({ message: 'hello world' })
    })
  })

  it('validates with a regex format and custom message', async () => {
    const validator = new Validator({
      formats: {
        sha1: {
          validate: /^[a-f0-9]{40}$/,
          message: 'needs to be in SHA-1 format'
        }
      }
    })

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

    await withApp({ models: { Hash }, validator }, async () => {
      const error = await Hash.query()
        .insert({ value: 'not-a-sha1' })
        .catch(error => error)
      expect(error).toBeInstanceOf(ValidationError)
      expect(JSON.stringify(error.data)).toContain(
        'needs to be in SHA-1 format'
      )
      const value = 'da39a3ee5e6b4b0d3255bfef95601890afd80709'
      expect(await Hash.query().insert({ value })).toMatchObject({ value })
    })
  })
})
