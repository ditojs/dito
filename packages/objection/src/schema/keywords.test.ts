import { Application } from '@ditojs/app'
import { HttpError } from '@ditojs/server'
import { createObjectionAdapter } from '../ObjectionAdapter.ts'
import {
  Model,
  type ModelClass,
  type ModelProperties,
  type ModelRelations
} from '../models/Model.ts'
import type { PlainObject, SchemaObject } from '../types.ts'

function createAdapter(models: Record<string, ModelClass>) {
  return createObjectionAdapter(
    new Application({ config: { log: { silent: true } } }),
    { models }
  )
}

function getValidationErrors(callback: () => unknown) {
  try {
    callback()
  } catch (error) {
    return getErrors(error)
  }
  throw new Error('Expected a validation error')
}

async function getAsyncValidationErrors(promise: Promise<unknown>) {
  return getErrors(
    await promise.then(
      () => {
        throw new Error('Expected a validation error')
      },
      error => error
    )
  )
}

function getErrors(error: unknown) {
  if (!(error instanceof HttpError)) {
    throw error
  }
  expect(error.status).toBe(400)
  expect(error.type).toBe('ModelValidation')
  return error.errors!
}

describe('validate keyword', () => {
  const receivedParams: PlainObject[] = []

  class Recipe extends Model {
    static properties: SchemaObject = {
      title: {
        type: 'string',
        validate({ data }: { data: string }) {
          if (data !== data.trim()) {
            throw new Error('must not have surrounding white-space')
          }
        }
      },
      servings: {
        type: 'integer',
        // Returning `false` without an error fails with the default message.
        validate: ({ data }: { data: number }) => data % 2 === 0
      },
      steps: {
        type: 'array',
        items: {
          type: 'string',
          validate(params: PlainObject) {
            receivedParams.push(params)
            return true
          }
        }
      },
      cuisine: {
        type: 'string',
        validate() {
          // Errors without a message are reported by their string conversion.
          throw Object.assign(new Error(), { toString: () => 'too spicy' })
        }
      },
      ingredients: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            amount: { type: 'number' }
          }
        },
        // Returned lists hold the errors, with paths within the value:
        validate: ({ data }: { data: PlainObject[] }) =>
          data.flatMap(({ name, amount }, index) => [
            ...(name ? [] : ['need names']),
            ...(
              amount > 0
                ? []
                : [{ path: [index, 'amount'], message: 'must be positive' }]
            )
          ])
      },
      code: {
        type: 'string',
        async validate({ data }: { data: string }) {
          await Promise.resolve()
          if (data.length !== 4) {
            throw new Error('must have exactly four characters')
          }
        }
      }
    }

    // Root-level validation, validating properties in context of each other.
    static schema = {
      validate({ data: recipe }: { data: PlainObject }) {
        if (recipe.servings > 8 && !recipe.title) {
          throw new Error('large recipes need a title')
        }
        return true
      }
    }
  }

  const adapter = createAdapter({ Recipe })

  beforeEach(() => {
    receivedParams.length = 0
  })

  it('passes when all validate functions succeed', () => {
    const recipe = Recipe.fromJson({ title: 'Soup', servings: 4 })
    expect(recipe).toBeInstanceOf(Recipe)
    expect(recipe.title).toBe('Soup')
  })

  it('reports thrown error messages at the property data path', () => {
    const errors = getValidationErrors(() =>
      Recipe.fromJson({ title: ' Soup ' })
    )
    expect(errors).toEqual({
      title: [
        { keyword: 'custom', message: 'must not have surrounding white-space' }
      ]
    })
  })

  it('reports the string conversion of errors without a message', () => {
    const errors = getValidationErrors(() =>
      Recipe.fromJson({ cuisine: 'thai' })
    )
    expect(errors).toEqual({
      cuisine: [{ keyword: 'custom', message: 'too spicy' }]
    })
  })

  it('reports a default error when a validate function returns false', () => {
    const errors = getValidationErrors(() => Recipe.fromJson({ servings: 3 }))
    expect(errors).toEqual({
      servings: [{ keyword: 'custom', message: 'is invalid' }]
    })
  })

  it('reports returned errors at their paths within the value', () => {
    const errors = getValidationErrors(() =>
      Recipe.fromJson({
        ingredients: [
          { name: 'salt', amount: 1 },
          { name: 'pepper', amount: 0 },
          { amount: -1 }
        ]
      })
    )
    expect(errors).toEqual({
      'ingredients': [{ keyword: 'custom', message: 'need names' }],
      'ingredients/1/amount': [
        { keyword: 'custom', message: 'must be positive' }
      ],
      'ingredients/2/amount': [
        { keyword: 'custom', message: 'must be positive' }
      ]
    })
  })

  it('passes when validate functions return empty lists', () => {
    const recipe = Recipe.fromJson({
      ingredients: [{ name: 'salt', amount: 1 }]
    })
    expect(recipe.ingredients).toHaveLength(1)
  })

  it('reports errors of root-level validate functions', () => {
    const errors = getValidationErrors(() => Recipe.fromJson({ servings: 10 }))
    expect(errors).toEqual({
      '': [{ keyword: 'custom', message: 'large recipes need a title' }]
    })
  })

  it('passes the value, the app, the adapter and the options', () => {
    Recipe.fromJson({ steps: ['chop', 'boil'] })
    const options = { patch: false, async: false, graph: false }
    expect(receivedParams).toEqual([
      { data: 'chop', app: adapter.app, adapter, options },
      { data: 'boil', app: adapter.app, adapter, options }
    ])
  })

  it('passes the options of graph and patch validation', async () => {
    await new Recipe().$validate(
      { steps: ['stir'] },
      { patch: true, graph: true, async: true }
    )
    expect(receivedParams).toEqual([
      expect.objectContaining({
        options: { patch: true, async: true, graph: true }
      })
    ])
  })

  it('skips async validate functions in synchronous validation', () => {
    expect(Recipe.fromJson({ code: 'abc' }).code).toBe('abc')
  })

  it('runs async validate functions in asynchronous validation', async () => {
    const recipe = await Recipe.fromJson({ code: 'abcd' }, { async: true })
    expect(recipe).toBeInstanceOf(Recipe)
    expect(recipe.code).toBe('abcd')
  })

  it('reports errors of async validate functions', async () => {
    const errors = await getAsyncValidationErrors(
      Recipe.fromJson({ code: 'abc' }, { async: true })
    )
    expect(errors).toEqual({
      code: [
        { keyword: 'custom', message: 'must have exactly four characters' }
      ]
    })
  })

  it('reports sync and async errors together in async validation', async () => {
    const errors = await getAsyncValidationErrors(
      Recipe.fromJson({ title: ' Soup', code: 'abc' }, { async: true })
    )
    expect(Object.keys(errors).toSorted()).toEqual(['code', 'title'])
  })
})

describe('instanceof keyword', () => {
  class Ingredient extends Model {
    static properties: ModelProperties = {
      name: { type: 'string' }
    }
  }

  class Pantry extends Model {
    static properties: SchemaObject = {
      label: {
        instanceof: 'Buffer'
      },
      stockedAt: {
        instanceof: ['Date', 'String']
      },
      favorite: {
        instanceof: 'Ingredient'
      },
      restockedAt: {
        instanceof: [Date]
      }
    }
  }

  createAdapter({ Ingredient, Pantry })

  it('accepts instances of built-in constructors', () => {
    const label = Buffer.from('flour')
    const pantry = Pantry.fromJson({ label, stockedAt: new Date() })
    expect(pantry.label).toBe(label)
  })

  it('accepts instances of any of the listed constructors', () => {
    // Only String objects are instances of `String`, not string primitives.
    expect(() =>
      Pantry.fromJson({ stockedAt: new String('today') })
    ).not.toThrow()
    const errors = getValidationErrors(() =>
      Pantry.fromJson({ stockedAt: 'today' })
    )
    expect(errors).toEqual({
      stockedAt: [
        { keyword: 'custom', message: 'must be an instance of Date, String' }
      ]
    })
  })

  it('accepts instances of models registered with the app', () => {
    const favorite = Ingredient.fromJson({ name: 'Salt' })
    expect(Pantry.fromJson({ favorite }).favorite).toBe(favorite)
  })

  it('rejects plain objects in place of model instances', () => {
    const errors = getValidationErrors(() =>
      Pantry.fromJson({ favorite: { name: 'Salt' } })
    )
    expect(errors).toEqual({
      favorite: [
        { keyword: 'custom', message: 'must be an instance of Ingredient' }
      ]
    })
  })

  it('accepts constructor functions as types', () => {
    const restockedAt = new Date()
    expect(Pantry.fromJson({ restockedAt }).restockedAt).toBe(restockedAt)
  })

  it('rejects unknown constructor names on setup', async () => {
    class Crate extends Model {
      static properties: SchemaObject = {
        packedAt: {
          instanceof: ['Date', 'Box']
        }
      }
    }
    await expect(createAdapter({ Crate }).setupModels()).rejects.toThrow(
      'Invalid instanceof: Date,Box.'
    )
  })
})

describe('relate keyword', () => {
  class Author extends Model {
    static properties: ModelProperties = {
      name: { type: 'string' }
    }
  }

  class Book extends Model {
    static properties: ModelProperties = {
      title: { type: 'string' }
    }

    static relations: ModelRelations = {
      author: {
        relation: 'belongsTo',
        from: 'Book.authorId',
        to: 'Author.id'
      }
    }
  }

  createAdapter({ Author, Book })

  it('accepts id references for related models', () => {
    const book = Book.fromJson({ title: 'Dune', author: { id: 1 } })
    expect(book.author).toBeInstanceOf(Author)
    expect(book.author.id).toBe(1)
  })

  it('accepts #ref references for related models', () => {
    const book = Book.fromJson(
      { title: 'Dune', author: { '#ref': 'frank' } },
      { graph: true }
    )
    expect(book.author['#ref']).toBe('frank')
  })

  it('validates related data that is not a reference against the model', () => {
    const errors = getValidationErrors(() =>
      Book.fromJson({ author: { id: 1, name: 3 } }, { graph: true })
    )
    expect(errors).toEqual({
      'author/name': [
        {
          keyword: 'invalid_type',
          message: 'must be a string'
        }
      ]
    })
  })
})

describe('required and empty formats', () => {
  class Checklist extends Model {
    static properties: ModelProperties = {
      title: {
        type: 'string',
        required: true
      },
      notes: {
        type: 'string',
        format: 'empty'
      }
    }
  }

  createAdapter({ Checklist })

  it('treats empty strings as missing required values', () => {
    const errors = getValidationErrors(() => Checklist.fromJson({ title: '' }))
    expect(errors).toEqual({
      title: [{ keyword: 'custom', message: 'is required' }]
    })
  })

  it('accepts empty values for the empty format', () => {
    expect(() =>
      Checklist.fromJson({ title: 'Groceries', notes: '' })
    ).not.toThrow()
  })

  it('rejects non-empty values for the empty format', () => {
    const errors = getValidationErrors(() =>
      Checklist.fromJson({ title: 'Groceries', notes: 'milk' })
    )
    expect(errors).toEqual({
      notes: [{ keyword: 'too_big', message: 'must be empty' }]
    })
  })

  it('checks only the sent required values in patch validation', () => {
    expect(() => Checklist.fromJson({}, { patch: true })).not.toThrow()
    const errors = getValidationErrors(() =>
      Checklist.fromJson({ title: '' }, { patch: true })
    )
    expect(errors).toEqual({
      title: [{ keyword: 'custom', message: 'is required' }]
    })
  })
})

describe('built-in types', () => {
  class Swatch extends Model {
    static properties: ModelProperties = {
      color: {
        type: 'color'
      },
      image: {
        type: 'asset',
        nullable: true
      }
    }
  }

  createAdapter({ Swatch })

  it('accepts the colors that the admin stores for the color type', () => {
    expect(Swatch.fromJson({ color: '#ff8800' }).color).toBe('#ff8800')
  })

  it('rejects other color strings for the color type', () => {
    for (const color of ['orange', 'rgb(255, 136, 0)']) {
      expect(getValidationErrors(() => Swatch.fromJson({ color }))).toEqual({
        color: [{ keyword: 'invalid_format', message: 'must be a hex color' }]
      })
    }
  })

  it('rejects non-string values for the color type', () => {
    for (const color of [255, { r: 255, g: 136, b: 0 }]) {
      const errors = getValidationErrors(() => Swatch.fromJson({ color }))
      expect(Object.keys(errors)).toEqual(['color'])
    }
  })

  it('accepts complete asset objects and null for nullable assets', () => {
    const image = {
      key: 'a1b2.png',
      name: 'photo.png',
      type: 'image/png',
      size: 1024,
      width: 640,
      height: 480
    }
    expect(Swatch.fromJson({ image }).image).toEqual(image)
    expect(Swatch.fromJson({ image: null }).image).toBe(null)
  })

  it('rejects asset objects with missing or unknown properties', () => {
    const errors = getValidationErrors(() =>
      Swatch.fromJson({
        image: { key: 'a1b2.png', name: 'photo.png', size: 1, extra: true }
      })
    )
    expect(errors).toEqual({
      'image/type': [{ keyword: 'custom', message: 'is required' }],
      'image': [
        {
          keyword: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ]
    })
  })
})
