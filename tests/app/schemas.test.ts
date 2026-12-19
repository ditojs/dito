import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './setup.js'

const text = { properties: { text: { type: 'string' } } }

// Variants share the properties next to them, and nest themselves through a
// function, as their own initializer can't reference them yet:
const block = {
  type: 'object',
  properties: { id: { type: 'string' } },
  variants: {
    heading: text,
    text,
    image: { properties: { url: { type: 'string' } } },
    group: { properties: { blocks: { type: 'array', items: () => block } } }
  }
}

class Book extends Model {
  declare id: number
  declare title: string
  declare blocks: Record<string, unknown>[]
  declare cover: Record<string, unknown> | null
  declare spine: Record<string, unknown> | null
  declare axes: Record<string, number> | null
  declare effect: Record<string, unknown> | null
  declare height: number | 'auto' | null

  static override properties: ModelProperties = {
    title: { type: 'string' },
    blocks: { type: 'array', items: block },
    spine: { ...block, nullable: true },
    // Variants by another tag:
    cover: {
      discriminator: 'kind',
      variants: {
        image: { properties: { url: { type: 'string' } } },
        color: { properties: { color: { type: 'string' } } }
      }
    },
    // A map, and an object with keys of any name next to its properties:
    axes: { keys: '^\\w{4}$', values: { type: 'number' } },
    effect: {
      type: 'object',
      properties: { type: { type: 'string', required: true } },
      values: true
    },
    height: { union: [{ type: 'number' }, { enum: ['auto'] }] }
  }
}

describe('Schemas in model properties', () => {
  const app = createTestApp({ models: { Book } })

  beforeAll(async () => {
    await createTestDatabase(app)
    await app.setup()
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  const blocks = [
    { id: 'a', type: 'heading', text: 'Chapter One' },
    { type: 'group', blocks: [{ type: 'image', url: 'cover.png' }] }
  ]

  async function getErrors(promise: PromiseLike<unknown>) {
    const error: any = await promise.then(
      () => null,
      error => error
    )
    return error?.errors
  }

  async function insertBook() {
    return Book.query().insertAndFetch({ title: 'Book' } as any)
  }

  it('inserts and patches valid variants, maps and unions', async () => {
    const book = await Book.query().insertAndFetch({
      title: 'Book',
      blocks,
      cover: { kind: 'color', color: 'red' },
      spine: blocks[0],
      axes: { wght: 400 },
      effect: { type: 'reverb', decay: 2 },
      height: 'auto'
    } as any)
    expect(book).toMatchObject({
      blocks,
      spine: blocks[0],
      axes: { wght: 400 },
      effect: { type: 'reverb', decay: 2 },
      height: 'auto'
    })
    await Book.query()
      .findById(book.id)
      .patch({ blocks: [{ type: 'text', text: 'The End' }] } as any)
    const patched = await Book.query().findById(book.id)
    expect(patched!.blocks).toEqual([{ type: 'text', text: 'The End' }])
  })

  it(`doesn't require variants that aren't required`, async () => {
    const book = await insertBook()
    expect(book.cover).toBe(null)
  })

  it('rejects unknown properties, also in nested variants', async () => {
    const unknown = [{ type: 'heading', text: 'Title', subtitle: 'Sub' }]
    const errors = {
      'blocks/0': [
        {
          keyword: 'unrecognized_keys',
          message: 'must not contain the key "subtitle"'
        }
      ]
    }
    expect(
      await getErrors(Book.query().insert({ blocks: unknown } as any))
    ).toEqual(errors)
    const { id } = await insertBook()
    expect(
      await getErrors(
        Book.query()
          .findById(id)
          .patch({ blocks: unknown } as any)
      )
    ).toEqual(errors)
    expect(
      await getErrors(
        Book.query().insert({
          blocks: [{ type: 'group', blocks: unknown }]
        } as any)
      )
    ).toEqual({
      'blocks/0/blocks/0': [
        {
          keyword: 'unrecognized_keys',
          message: 'must not contain the key "subtitle"'
        }
      ]
    })
  })

  it('rejects properties of other variants than the selected one', async () => {
    expect(
      await getErrors(
        Book.query().insert({ cover: { kind: 'image', color: 'red' } } as any)
      )
    ).toEqual({
      cover: [
        {
          keyword: 'unrecognized_keys',
          message: 'must not contain the key "color"'
        }
      ]
    })
  })

  it('rejects unknown and missing tags, also in patches', async () => {
    expect(
      await getErrors(
        Book.query().insert({ blocks: [{ type: 'video' }] } as any)
      )
    ).toEqual({
      'blocks/0/type': [
        {
          keyword: 'invalid_union',
          message: 'must be one of the allowed values'
        }
      ]
    })
    const { id } = await insertBook()
    expect(
      await getErrors(
        Book.query()
          .findById(id)
          .patch({ cover: { url: 'cover.png' } } as any)
      )
    ).toEqual({
      'cover/kind': [{ keyword: 'invalid_union', message: 'is required' }]
    })
  })

  it('rejects keys and values outside maps and unions', async () => {
    expect(
      await getErrors(
        Book.query().insert({ axes: { weight: 400 }, height: 'none' } as any)
      )
    ).toEqual({
      'axes/weight': [
        { keyword: 'invalid_key', message: 'is not an allowed key' }
      ],
      'height': [
        {
          keyword: 'invalid_union',
          message: 'must be one of the allowed values'
        }
      ]
    })
  })
})
