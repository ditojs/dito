import { Application, ValidationError } from '@ditojs/app'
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

function getValidationErrors(callback: () => unknown): PlainObject {
  try {
    callback()
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError)
    return (error as ValidationError).data?.errors as PlainObject
  }
  throw new Error('Expected a validation error')
}

async function getAsyncValidationErrors(
  promise: Promise<unknown>
): Promise<PlainObject> {
  const error = await promise.then(
    () => {
      throw new Error('Expected a validation error')
    },
    error => error
  )
  expect(error).toBeInstanceOf(ValidationError)
  return error.data.errors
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
      tags: {
        type: 'object',
        patternProperties: {
          '^[a-z]+$': {
            type: 'string',
            validate(params: PlainObject) {
              receivedParams.push(params)
              return true
            }
          }
        }
      },
      slug: {
        type: 'string',
        validate({ data }: { data: string }) {
          // Throw an error that carries Ajv-style errors itself.
          const error: Error & { errors?: PlainObject[] } = new Error(
            'invalid slug'
          )
          error.errors = [
            {
              instancePath: '/0',
              keyword: 'pattern',
              message: 'must only contain lowercase characters',
              params: {}
            }
          ]
          if (data !== data.toLowerCase()) throw error
        }
      },
      cuisine: {
        type: 'string',
        validate() {
          // Errors without a message are reported by their string conversion.
          throw Object.assign(new Error(), { toString: () => 'too spicy' })
        }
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
        {
          keyword: 'validate',
          message: 'must not have surrounding white-space',
          params: {}
        }
      ]
    })
  })

  it('reports the string conversion of errors without a message', () => {
    const errors = getValidationErrors(() =>
      Recipe.fromJson({ cuisine: 'thai' })
    )
    expect(errors).toEqual({
      cuisine: [{ keyword: 'validate', message: 'too spicy', params: {} }]
    })
  })

  it('reports a default error when a validate function returns false', () => {
    const errors = getValidationErrors(() => Recipe.fromJson({ servings: 3 }))
    expect(Object.keys(errors)).toEqual(['servings'])
    expect(errors.servings[0].keyword).toBe('validate')
  })

  it('prefixes Ajv-style errors thrown by validate functions', () => {
    const errors = getValidationErrors(() => Recipe.fromJson({ slug: 'Pasta' }))
    expect(errors).toEqual({
      'slug/0': [
        {
          keyword: 'pattern',
          message: 'must only contain lowercase characters',
          params: {}
        }
      ]
    })
  })

  it('reports errors of root-level validate functions', () => {
    const errors = getValidationErrors(() => Recipe.fromJson({ servings: 10 }))
    expect(errors).toEqual({
      '': [
        {
          keyword: 'validate',
          message: 'large recipes need a title',
          params: {}
        }
      ]
    })
  })

  it('passes array indices to validate functions as parentIndex', () => {
    const recipe = { steps: ['chop', 'boil'] }
    Recipe.fromJson(recipe)
    expect(receivedParams).toHaveLength(2)
    const [first, second] = receivedParams
    expect(first).toMatchObject({
      data: 'chop',
      parentIndex: 0,
      instancePath: '/steps/0'
    })
    expect(first).not.toHaveProperty('parentKey')
    expect(second).toMatchObject({ data: 'boil', parentIndex: 1 })
    expect(first.parentData).toEqual(['chop', 'boil'])
    expect(first.rootData).toMatchObject(recipe)
  })

  it('passes object keys to validate functions as parentKey', () => {
    Recipe.fromJson({ tags: { cuisine: 'italian' } })
    expect(receivedParams).toHaveLength(1)
    const [params] = receivedParams
    expect(params).toMatchObject({
      data: 'italian',
      parentKey: 'cuisine',
      instancePath: '/tags/cuisine'
    })
    expect(params).not.toHaveProperty('parentIndex')
  })

  it('passes the app, adapter, validator and options to validate functions', () => {
    Recipe.fromJson({ steps: ['stir'] })
    const [params] = receivedParams
    expect(params.app).toBe(adapter.app)
    expect(params.adapter).toBe(adapter)
    expect(params.validator).toBe(adapter.validator)
    expect(params.ctx.app).toBe(adapter.app)
    expect(params.options).toBeInstanceOf(Object)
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
        {
          keyword: 'validate',
          message: 'must have exactly four characters',
          params: {}
        }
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
      unknown: {
        instanceof: ['NotAModelOrConstructor', { name: 'Date' }]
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
    expect(errors.stockedAt[0].keyword).toBe('instanceof')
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
        expect.objectContaining({ keyword: 'instanceof' })
      ]
    })
  })

  it('rejects values for unknown constructor names and objects', () => {
    const errors = getValidationErrors(() =>
      Pantry.fromJson({ unknown: new Date() })
    )
    expect(errors.unknown[0].keyword).toBe('instanceof')
  })

  it('accepts constructor functions as types', () => {
    class Shelf extends Model {
      static properties: SchemaObject = {
        restockedAt: {
          instanceof: [Date]
        }
      }
    }
    createAdapter({ Shelf })
    const restockedAt = new Date()
    expect(Shelf.fromJson({ restockedAt }).restockedAt).toBe(restockedAt)
  })

  it('rejects types that are neither names nor constructors', () => {
    class Crate extends Model {
      static properties: SchemaObject = {
        packedAt: {
          instanceof: 42
        }
      }
    }
    createAdapter({ Crate })
    expect(() => Crate.fromJson({ packedAt: new Date() })).toThrow(
      'keyword "instanceof" value is invalid'
    )
  })
})

describe('range keyword', () => {
  class Rating extends Model {
    static properties: ModelProperties = {
      stars: {
        type: 'integer',
        range: [1, 5]
      },
      percentage: {
        type: 'number',
        range: [0, 100]
      }
    }
  }

  createAdapter({ Rating })

  it('accepts values on and within the boundaries', () => {
    expect(() => Rating.fromJson({ stars: 1, percentage: 0 })).not.toThrow()
    expect(() => Rating.fromJson({ stars: 5, percentage: 100 })).not.toThrow()
    expect(() => Rating.fromJson({ percentage: 33.3 })).not.toThrow()
  })

  it('reports `range` errors with the message of @ditojs/schema', () => {
    const errors = getValidationErrors(() =>
      Rating.fromJson({ stars: 0, percentage: 100.5 })
    )
    expect(errors).toEqual({
      stars: [
        {
          message: 'must be between 1 and 5',
          keyword: 'range',
          params: {}
        }
      ],
      percentage: [
        {
          message: 'must be between 0 and 100',
          keyword: 'range',
          params: {}
        }
      ]
    })
  })

  it('rejects range definitions that are not number pairs', () => {
    class Broken extends Model {
      static properties: ModelProperties = {
        stars: {
          type: 'integer',
          range: [1]
        }
      }
    }
    createAdapter({ Broken })
    // Schemas compile lazily, on the first validation.
    expect(() => Broken.fromJson({ stars: 1 })).toThrow(
      /keyword "range" value is invalid/
    )
  })
})

describe('decimals keyword', () => {
  class Product extends Model {
    static properties: ModelProperties = {
      price: {
        type: 'number',
        nullable: true,
        decimals: 2
      },
      weight: {
        type: 'number',
        decimals: '*'
      }
    }
  }

  createAdapter({ Product })

  it('accepts numbers with up to the given decimal places, and null', () => {
    expect(() => Product.fromJson({ price: 1.25, weight: 0.125 })).not.toThrow()
    expect(() => Product.fromJson({ price: 3 })).not.toThrow()
    expect(() => Product.fromJson({ price: null })).not.toThrow()
  })

  it('reports `decimals` errors with the message of @ditojs/schema', () => {
    const errors = getValidationErrors(() => Product.fromJson({ price: 1.255 }))
    expect(errors).toEqual({
      price: [
        {
          message: 'must be a number with at most 2 decimal places',
          keyword: 'decimals',
          params: {}
        }
      ]
    })
  })

  it('rejects decimals definitions that are no counts', () => {
    class Broken extends Model {
      static properties: ModelProperties = {
        price: {
          type: 'number',
          decimals: -1
        }
      }
    }
    createAdapter({ Broken })
    // Schemas compile lazily, on the first validation.
    expect(() => Broken.fromJson({ price: 1 })).toThrow(
      /keyword "decimals" value is invalid/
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
    // The silent `relate` keyword itself is never reported.
    expect(errors['author/name']).toEqual([
      expect.objectContaining({ keyword: 'type' })
    ])
    expect(
      Object.values(errors)
        .flat()
        .some(error => error.keyword === 'relate')
    ).toBe(false)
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
      title: [
        {
          keyword: 'format',
          message: 'is required',
          params: { format: 'required' }
        }
      ]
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
      notes: [
        {
          keyword: 'format',
          message: 'must be empty',
          params: { format: 'empty' }
        }
      ]
    })
  })

  it('checks only the sent required values in patch validation', () => {
    expect(() => Checklist.fromJson({}, { patch: true })).not.toThrow()
    const errors = getValidationErrors(() =>
      Checklist.fromJson({ title: '' }, { patch: true })
    )
    expect(errors).toEqual({
      title: [
        {
          keyword: 'format',
          message: 'is required',
          params: { format: 'required' }
        }
      ]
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
      expect(() => Swatch.fromJson({ color })).toThrow(ValidationError)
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
    expect(errors.image).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          keyword: 'required',
          params: { missingProperty: 'type' }
        }),
        expect.objectContaining({
          keyword: 'unevaluatedProperties',
          params: { unevaluatedProperty: 'extra' }
        })
      ])
    )
  })
})
