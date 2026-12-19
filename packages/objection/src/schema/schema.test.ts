import { z } from 'zod'
import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '../ObjectionAdapter.ts'
import { Model, type ModelProperties } from '../models/Model.ts'
import {
  convertSchema,
  getIssueMessage,
  type ConvertOptions
} from './schema.ts'
import type { SchemaObject } from '../types.ts'

class Author extends Model {
  static properties: ModelProperties = {
    name: { type: 'string', required: true }
  }
}

const adapter = createObjectionAdapter(
  new Application({ config: { log: { silent: true } } }),
  {
    models: { Author },
    formats: {
      slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug'),
      // Formats without messages of their own get the ones of the issues:
      numeric: z.union([z.number(), z.boolean()]),
      never: z.string().refine(() => false)
    }
  }
)

// The issues of validating `data`, as the validation errors report them:
function validate(
  schema: SchemaObject,
  data: unknown,
  options?: ConvertOptions
) {
  const result = convertSchema(schema, adapter, options).safeParse(data, {
    error: getIssueMessage
  })
  return result.success
    ? []
    : result.error.issues.map(({ path, code, message }) => ({
        path,
        code,
        message
      }))
}

function parse(schema: SchemaObject, data: unknown, options?: ConvertOptions) {
  return convertSchema(schema, adapter, options).parse(data)
}

describe('convertSchema()', () => {
  describe('types', () => {
    it('validates the JSON types and text', () => {
      expect(validate({ type: 'string' }, 'Dune')).toEqual([])
      expect(validate({ type: 'text' }, 'Dune')).toEqual([])
      expect(validate({ type: 'integer' }, 1.5)).toEqual([
        {
          path: [],
          code: 'invalid_type',
          message: 'must be a whole number'
        }
      ])
      expect(validate({ type: 'string' }, 1)).toEqual([
        {
          path: [],
          code: 'invalid_type',
          message: 'must be a string'
        }
      ])
      expect(validate({ type: 'boolean' }, true)).toEqual([])
      expect(validate({ type: 'null' }, null)).toEqual([])
      expect(validate({ type: ['string', 'number'] }, 1)).toEqual([])
      expect(validate({ type: ['string', 'null'] }, null)).toEqual([])
    })

    it('accepts dates and date strings for the date types', () => {
      for (const type of ['date', 'datetime', 'timestamp']) {
        expect(validate({ type }, new Date())).toEqual([])
        expect(validate({ type }, '2026-10-20')).toEqual([])
        expect(validate({ type }, '2026-10-20T12:00:00Z')).toEqual([])
        expect(validate({ type }, '2026-10-20T12:00:00+02:00')).toEqual([])
        expect(validate({ type }, 'tomorrow')).toEqual([
          { path: [], code: 'invalid_union', message: 'must be a date' }
        ])
      }
    })

    it('validates model names as the data of the model', () => {
      const schema = {
        type: 'object',
        properties: { author: { type: 'Author' } }
      }
      expect(validate(schema, { author: { name: 'Frank' } })).toEqual([])
      expect(validate(schema, { author: { name: 1 } })).toEqual([
        {
          path: ['author', 'name'],
          code: 'invalid_type',
          message: 'must be a string'
        }
      ])
      expect(validate(schema, { author: {} })).toEqual([
        { path: ['author', 'name'], code: 'custom', message: 'is required' }
      ])
    })

    it('rejects unknown types', () => {
      expect(() => convertSchema({ type: 'Editor' }, adapter)).toThrow(
        `Unknown type 'Editor'.`
      )
    })
  })

  describe('checks', () => {
    it('reports the messages of Zod', () => {
      expect(validate({ type: 'string', minLength: 3 }, 'ab')).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must be at least 3 characters long'
        }
      ])
      expect(validate({ type: 'string', maxLength: 3 }, 'abcd')).toEqual([
        {
          path: [],
          code: 'too_big',
          message: 'must be at most 3 characters long'
        }
      ])
      expect(validate({ type: 'string', pattern: '^[a-z]+$' }, 'A')).toEqual([
        {
          path: [],
          code: 'invalid_format',
          message: 'must match pattern "^[a-z]+$"'
        }
      ])
      expect(validate({ type: 'integer', minimum: 1 }, 0)).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must be 1 or more'
        }
      ])
      expect(validate({ type: 'number', maximum: 5 }, 6)).toEqual([
        {
          path: [],
          code: 'too_big',
          message: 'must be 5 or less'
        }
      ])
      expect(validate({ type: 'integer', multipleOf: 5 }, 7)).toEqual([
        {
          path: [],
          code: 'not_multiple_of',
          message: 'must be a multiple of 5'
        }
      ])
      expect(validate({ type: 'array', minItems: 1 }, [])).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must contain at least one item'
        }
      ])
      expect(validate({ type: 'array', maxItems: 1 }, [1, 2])).toEqual([
        {
          path: [],
          code: 'too_big',
          message: 'must contain at most one item'
        }
      ])
      expect(validate({ enum: ['a', 'b'] }, 'c')).toEqual([
        {
          path: [],
          code: 'invalid_value',
          message: 'must be one of the allowed values'
        }
      ])
      expect(validate({ const: 'a' }, 'b')).toEqual([
        {
          path: [],
          code: 'invalid_value',
          message: 'must be equal to constant'
        }
      ])
    })

    it('compares enum and const values of objects by equality', () => {
      const schema = { enum: [{ x: 1 }, [1, 2]] }
      expect(validate(schema, { x: 1 })).toEqual([])
      expect(validate(schema, [1, 2])).toEqual([])
      expect(validate(schema, { x: 2 })).toEqual([
        {
          path: [],
          code: 'custom',
          message: 'must be one of the allowed values'
        }
      ])
    })

    it('keeps type and sibling checks alongside enum and const', () => {
      expect(validate({ type: 'string', enum: [1, 'a'] }, 'a')).toEqual([])
      expect(validate({ type: 'string', enum: [1, 'a'] }, 1)).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a string' }
      ])
      expect(
        validate({ type: 'string', minLength: 2, enum: ['a', 'ab'] }, 'a')
      ).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must be at least 2 characters long'
        }
      ])
      expect(validate({ type: 'string', const: 1 }, 1)).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a string' }
      ])
    })

    it('validates `range` as minimum and maximum', () => {
      const schema = { type: 'integer', range: [1, 5] }
      expect(validate(schema, 1)).toEqual([])
      expect(validate(schema, 5)).toEqual([])
      expect(validate(schema, 0)).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must be 1 or more'
        }
      ])
      expect(() => convertSchema({ type: 'number', range: [1] }, adapter))
        .toThrow('Invalid range: [1].')
    })

    it('validates `decimals`', () => {
      expect(validate({ type: 'number', decimals: 2 }, 1.25)).toEqual([])
      expect(validate({ type: 'number', decimals: 2 }, 1)).toEqual([])
      expect(validate({ type: 'number', decimals: 2 }, 1.255)).toEqual([
        {
          path: [],
          code: 'custom',
          message: 'must be a number with at most 2 decimal places'
        }
      ])
      expect(validate({ type: 'number', decimals: 1 }, 1.25)).toEqual([
        {
          path: [],
          code: 'custom',
          message: 'must be a number with at most one decimal place'
        }
      ])
      expect(validate({ type: 'number', decimals: 0 }, 1.5)).toEqual([
        { path: [], code: 'custom', message: 'must be a whole number' }
      ])
      expect(validate({ type: 'number', decimals: 2 }, 1e-7)).toHaveLength(1)
      expect(validate({ type: 'number', decimals: '*' }, 1.255)).toEqual([])
      expect(() => convertSchema({ type: 'number', decimals: -1 }, adapter))
        .toThrow('Invalid decimals: -1.')
    })

    it('validates `instanceof` with constructors, their names and models', () => {
      expect(validate({ instanceof: 'Date' }, new Date())).toEqual([])
      expect(validate({ instanceof: [Date] }, new Date())).toEqual([])
      expect(validate({ instanceof: 'Author' }, new Author())).toEqual([])
      expect(validate({ instanceof: ['Date', 'Buffer'] }, 'today')).toEqual([
        {
          path: [],
          code: 'custom',
          message: 'must be an instance of Date, Buffer'
        }
      ])
      expect(() => convertSchema({ instanceof: 42 }, adapter)).toThrow(
        'Invalid instanceof: 42.'
      )
      expect(() => convertSchema({ instanceof: 'Shelf' }, adapter)).toThrow(
        'Invalid instanceof: Shelf.'
      )
    })
  })

  describe('formats', () => {
    it('validates the standard formats with the checks of Zod', () => {
      expect(validate({ format: 'email' }, 'ada@example.com')).toEqual([])
      expect(validate({ format: 'email' }, 'ada')).toEqual([
        {
          path: [],
          code: 'invalid_format',
          message: 'must be a valid email address'
        }
      ])
      expect(validate({ format: 'uri' }, 'https://example.com')).toEqual([])
      expect(validate({ format: 'date' }, '2026-10-20')).toEqual([])
      expect(validate({ format: 'date-time' }, '2026-10-20')).toHaveLength(1)
      expect(validate({ format: 'hostname' }, 'example.com')).toEqual([])
    })

    it('accepts the email addresses that 7.x accepted', () => {
      for (const email of [
        'a&b@x.com',
        'a/b@x.com',
        'a=b@x.com',
        'a!b@x.com',
        'x@domain.xn--p1ai',
        'a@x.c0m',
        `o'neil+x@x.co.uk`,
        'a_b@x.com'
      ]) {
        expect(validate({ format: 'email' }, email)).toEqual([])
      }
      for (const email of ['a@', '@x.com', 'a b@x.com', 'a@x']) {
        expect(validate({ format: 'email' }, email)).toHaveLength(1)
      }
    })

    it(`validates Dito.js' own formats`, () => {
      expect(validate({ format: 'color' }, '#ff8800')).toEqual([])
      expect(validate({ type: 'color' }, '#f80')).toEqual([])
      expect(validate({ type: 'color' }, 'orange')).toEqual([
        { path: [], code: 'invalid_format', message: 'must be a hex color' }
      ])
      expect(validate({ format: 'empty' }, '')).toEqual([])
      expect(validate({ format: 'empty' }, 'milk')).toEqual([
        { path: [], code: 'too_big', message: 'must be empty' }
      ])
    })

    it('validates the formats of the app together with other checks', () => {
      const schema = { type: 'string', format: 'slug', maxLength: 4 }
      expect(validate(schema, 'dune')).toEqual([])
      expect(validate(schema, 'Dune')).toEqual([
        { path: [], code: 'invalid_format', message: 'must be a slug' }
      ])
      expect(validate(schema, 'dune-2')).toEqual([
        {
          path: [],
          code: 'too_big',
          message: 'must be at most 4 characters long'
        }
      ])
    })

    it('rejects unknown formats', () => {
      expect(() => convertSchema({ format: 'isbn' }, adapter)).toThrow(
        `Unknown format 'isbn'.`
      )
    })
  })

  describe('required', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string', required: true },
        year: { type: 'integer' },
        isbn: { type: 'string' }
      },
      required: ['isbn']
    }

    it(`rejects missing, null and empty values with Dito.js' required`, () => {
      const issue = {
        path: ['title'],
        code: 'custom',
        message: 'is required'
      }
      expect(validate(schema, { isbn: '1' })).toEqual([issue])
      expect(validate(schema, { title: null, isbn: '1' })).toEqual([issue])
      expect(validate(schema, { title: '', isbn: '1' })).toEqual([issue])
    })

    it('rejects null for nullable required values', () => {
      const schema = { type: 'string', nullable: true, required: true }
      expect(validate(schema, null)).toEqual([
        { path: [], code: 'custom', message: 'is required' }
      ])
    })

    it('requires the keys of JSON Schema `required` arrays', () => {
      expect(validate(schema, { title: 'Dune' })).toEqual([
        {
          path: ['isbn'],
          code: 'invalid_type',
          message: 'is required'
        }
      ])
    })

    it('validates only the given properties in patches', () => {
      expect(validate(schema, {}, { patch: true })).toEqual([])
      expect(validate(schema, { title: '' }, { patch: true })).toEqual([
        { path: ['title'], code: 'custom', message: 'is required' }
      ])
    })

    it('keeps required properties on nested JSON objects during patches', () => {
      const nestedSchema = {
        type: 'object',
        properties: {
          title: { type: 'string', required: true },
          meta: {
            type: 'object',
            properties: {
              author: { type: 'string', required: true }
            }
          }
        }
      }
      expect(validate(nestedSchema, {}, { patch: true })).toEqual([])
      expect(
        validate(nestedSchema, { meta: { author: 'Ada' } }, { patch: true })
      ).toEqual([])
      expect(validate(nestedSchema, { meta: {} }, { patch: true })).toEqual([
        { path: ['meta', 'author'], code: 'custom', message: 'is required' }
      ])
    })
  })

  describe('defaults', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string', default: '' },
        isPublic: { type: 'boolean', default: false },
        createdAt: { type: 'timestamp', default: 'now()' },
        options: {
          type: 'object',
          default: {},
          properties: { size: { type: 'integer', default: 1 } }
        }
      }
    }

    it('applies defaults, also nested and falsy ones', () => {
      expect(parse(schema, {})).toEqual({
        title: '',
        isPublic: false,
        options: { size: 1 }
      })
    })

    it('applies no defaults in patches', () => {
      expect(parse(schema, {}, { patch: true })).toEqual({})
    })
  })

  describe('combined schemas', () => {
    const tooShort = {
      path: [],
      code: 'too_small',
      message: 'must be at least 10 characters long'
    }

    it('applies the checks of schemas and their references', () => {
      const schema = {
        $ref: '#name',
        minLength: 10,
        definitions: { '#name': { type: 'string', minLength: 2 } }
      }
      expect(validate(schema, 'Dune')).toEqual([tooShort])
      expect(validate({ ...schema, minLength: 1 }, 'D')).toEqual([
        { ...tooShort, message: 'must be at least 2 characters long' }
      ])
    })

    it('applies the checks of all parts of allOf', () => {
      const schema = {
        type: 'string',
        allOf: [{ pattern: '^D' }, { pattern: 'e$' }]
      }
      expect(validate(schema, 'Dune')).toEqual([])
      expect(validate(schema, 'Done.')).toEqual([
        {
          path: [],
          code: 'invalid_format',
          message: 'must match pattern "e$"'
        }
      ])
      expect(validate(schema, 'dune')).toEqual([
        {
          path: [],
          code: 'invalid_format',
          message: 'must match pattern "^D"'
        }
      ])
    })

    it('takes nullable from the schema over its reference', () => {
      const schema = {
        $ref: '#name',
        nullable: false,
        definitions: { '#name': { type: 'string', nullable: true } }
      }
      expect(validate(schema, null)).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a string' }
      ])
      expect(validate({ ...schema, nullable: undefined }, null)).toEqual([])
    })
  })

  describe('objects', () => {
    it('closes objects with properties', () => {
      const schema = {
        type: 'object',
        properties: { title: { type: 'string' } }
      }
      expect(validate(schema, { title: 'Dune', year: 1965 })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ])
    })

    it('keeps objects without properties open', () => {
      expect(validate({ type: 'object' }, { year: 1965 })).toEqual([])
      expect(
        validate(
          {
            type: 'object',
            properties: { title: { type: 'string' } },
            unevaluatedProperties: true
          },
          { year: 1965 }
        )
      ).toEqual([])
    })

    it('validates patternProperties and additionalProperties', () => {
      const schema = {
        type: 'object',
        properties: { title: { type: 'string' } },
        patternProperties: { '^x-': { type: 'integer' } }
      }
      expect(validate(schema, { 'title': 'Dune', 'x-year': 1965 })).toEqual([])
      expect(validate(schema, { 'x-year': '1965' })).toEqual([
        {
          path: ['x-year'],
          code: 'invalid_type',
          message: 'must be a whole number'
        }
      ])
      expect(validate(schema, { year: 1965 })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ])
      const record = {
        type: 'object',
        additionalProperties: { type: 'integer' }
      }
      expect(validate(record, { a: 1 })).toEqual([])
      expect(validate(record, { a: 'b' })).toHaveLength(1)
    })

    it('applies additionalProperties only to keys outside patternProperties', () => {
      const schema = {
        type: 'object',
        properties: { title: { type: 'string' } },
        patternProperties: { '^x-': { type: 'integer' } },
        additionalProperties: { type: 'boolean' }
      }
      expect(
        validate(schema, { 'title': 'Dune', 'x-year': 1965, 'active': true })
      ).toEqual([])
      expect(validate(schema, { 'x-year': '1965' })).toEqual([
        {
          path: ['x-year'],
          code: 'invalid_type',
          message: 'must be a whole number'
        }
      ])
      expect(validate(schema, { active: 'yes' })).toEqual([
        {
          path: ['active'],
          code: 'invalid_type',
          message: 'must be a boolean'
        }
      ])
    })

    it('closes objects combined through allOf at the outer level', () => {
      const schema = {
        type: 'object',
        allOf: [
          { type: 'object', properties: { title: { type: 'string' } } },
          { type: 'object', properties: { year: { type: 'integer' } } }
        ]
      }
      expect(validate(schema, { title: 'Dune', year: 1965 })).toEqual([])
      expect(validate(schema, { title: 'Dune', isbn: '1' })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ])
    })

    it('extends base definitions through allOf', () => {
      const schema = {
        type: 'object',
        properties: {
          book: {
            allOf: [
              { $ref: '#Work' },
              { properties: { pages: { type: 'integer' } } }
            ]
          }
        },
        definitions: {
          '#Work': {
            type: 'object',
            properties: { title: { type: 'string', required: true } }
          }
        }
      }
      expect(validate(schema, { book: { title: 'Dune', pages: 412 } }))
        .toEqual([])
      expect(validate(schema, { book: { pages: 412, isbn: '1' } })).toEqual([
        {
          path: ['book', 'title'],
          code: 'custom',
          message: 'is required'
        },
        {
          path: ['book'],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ])
    })

    it('validates nullable objects', () => {
      const schema = {
        type: 'object',
        nullable: true,
        properties: { title: { type: 'string' } }
      }
      expect(validate(schema, null)).toEqual([])
      expect(validate(schema, { title: 'Dune' })).toEqual([])
    })
  })

  describe('arrays', () => {
    it('validates items and prefixItems', () => {
      expect(validate({ type: 'array', items: { type: 'integer' } }, [1, 'a']))
        .toEqual([
          {
            path: [1],
            code: 'invalid_type',
            message: 'must be a whole number'
          }
        ])
    })

    it('validates fixed-length tuples', () => {
      const tuple = {
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'integer' }],
        items: false,
        minItems: 1
      }
      expect(validate(tuple, ['a'])).toEqual([])
      expect(validate(tuple, ['a', 1])).toEqual([])
      expect(validate(tuple, [])).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must contain at least one item'
        }
      ])
      expect(validate(tuple, ['a', 'b'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
      expect(validate(tuple, ['a', 1, 2])).toEqual([
        { path: [], code: 'too_big', message: 'must contain at most 2 items' }
      ])
      // Without `minItems`, tuple items are optional, as in JSON Schema:
      expect(validate({ ...tuple, minItems: undefined }, [])).toEqual([])
    })

    it('validates tuples with the rest of their items', () => {
      const tuple = {
        type: 'array',
        prefixItems: [{ type: 'string' }],
        items: { type: 'integer' },
        maxItems: 3
      }
      expect(validate(tuple, ['a', 1, 2])).toEqual([])
      expect(validate(tuple, ['a', 'b'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
      expect(validate(tuple, ['a', 1, 2, 3])).toEqual([
        { path: [], code: 'too_big', message: 'must contain at most 3 items' }
      ])
    })

    it('requires the items that minItems asks for beyond the tuple', () => {
      const tuple = {
        type: 'array',
        prefixItems: [{ type: 'string' }],
        items: { type: 'integer' },
        minItems: 3
      }
      expect(validate(tuple, ['a', 1, 2])).toEqual([])
      expect(validate(tuple, ['a', 1])).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must contain at least 3 items'
        }
      ])
    })

    it('limits tuples without rest to maxItems below their length', () => {
      const tuple = {
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'integer' }],
        items: false,
        maxItems: 1
      }
      expect(validate(tuple, ['a'])).toEqual([])
      expect(validate(tuple, ['a', 1])).toEqual([
        { path: [], code: 'too_big', message: 'must contain at most one item' }
      ])
    })

    it.for([
      // The longest tuple decides the length, in any order:
      [[[{ type: 'string' }], [{ type: 'string' }, { type: 'integer' }]]],
      [[[{ type: 'string' }, { type: 'integer' }], [{ type: 'string' }]]]
    ] as const)('merges the tuples of allOf parts', ([parts]) => {
      const schema = {
        allOf: parts.map(prefixItems => ({ type: 'array', prefixItems }))
      }
      expect(validate(schema, ['a', 1])).toEqual([])
      expect(validate(schema, ['a'])).toEqual([])
      expect(validate(schema, ['a', 'b'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
    })

    it('only accepts empty lists for items: false without a tuple', () => {
      const schema = { type: 'array', items: false }
      expect(validate(schema, [])).toEqual([])
      expect(validate(schema, [1])).toEqual([
        { path: [], code: 'too_big', message: 'must be empty' }
      ])
    })
  })

  describe('alternatives', () => {
    const schema = {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            properties: { title: { type: 'string', required: true } }
          },
          {
            type: 'object',
            properties: { name: { type: 'string', required: true } }
          }
        ]
      }
    }

    it('validates oneOf alternatives', () => {
      expect(validate(schema, [{ title: 'Dune' }, { name: 'Frank' }]))
        .toEqual([])
      expect(validate(schema, [{ year: 1965 }])).toEqual([
        {
          path: [0],
          code: 'invalid_union',
          message: 'must match exactly one schema in oneOf'
        }
      ])
    })

    it('validates anyOf alternatives', () => {
      const schema = { anyOf: [{ type: 'string' }, { type: 'integer' }] }
      expect(validate(schema, 'a')).toEqual([])
      expect(validate(schema, 1)).toEqual([])
      expect(validate(schema, true)).toHaveLength(1)
    })

    it('picks alternatives by their discriminator', () => {
      const schema = {
        type: 'object',
        properties: { id: { type: 'integer' } },
        discriminator: { propertyName: 'type' },
        oneOf: [
          {
            properties: {
              type: { const: 'book' },
              pages: { type: 'integer', required: true }
            }
          },
          {
            properties: {
              type: { enum: ['film', 'series'] },
              minutes: { type: 'integer' }
            }
          }
        ]
      }
      expect(validate(schema, { id: 1, type: 'book', pages: 412 })).toEqual([])
      expect(validate(schema, { type: 'series', minutes: 50 })).toEqual([])
      expect(validate(schema, { type: 'book', pages: 'many' })).toEqual([
        {
          path: ['pages'],
          code: 'invalid_type',
          message: 'must be a whole number'
        }
      ])
      expect(validate(schema, { type: 'book', pages: 1, minutes: 1 })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ])
      expect(validate(schema, { type: 'song' })).toEqual([
        {
          path: ['type'],
          code: 'invalid_union',
          message: 'must be one of the allowed values'
        }
      ])
    })

    it('reports a discriminated union that is not an object', () => {
      const schema = {
        discriminator: { propertyName: 'type' },
        oneOf: [{ properties: { type: { const: 'book' } } }]
      }
      expect(validate(schema, 'book')).toEqual([
        { path: [], code: 'invalid_type', message: 'must be an object' }
      ])
    })

    it('keeps the discriminator required in patches', () => {
      const schema = {
        discriminator: { propertyName: 'type' },
        oneOf: [
          {
            properties: { type: { const: 'book' }, pages: { type: 'integer' } }
          }
        ]
      }
      expect(validate(schema, { type: 'book' }, { patch: true })).toEqual([])
      expect(validate(schema, { pages: 1 }, { patch: true })).toHaveLength(1)
    })
  })

  describe('definitions', () => {
    it('resolves nested definitions from anywhere in the schema', () => {
      const schema = {
        type: 'object',
        properties: {
          year: { $ref: '#year' },
          work: {
            type: 'object',
            properties: { author: { $ref: '#author' } },
            definitions: {
              '#author': {
                type: 'object',
                properties: { name: { $ref: '#name' } },
                definitions: { '#name': { type: 'string' } }
              }
            }
          }
        },
        definitions: { '#year': { type: 'integer' } }
      }
      expect(validate(schema, { year: 1965, work: { author: { name: 'F' } } }))
        .toEqual([])
      expect(validate(schema, { work: { author: { name: 1 } } })).toEqual([
        {
          path: ['work', 'author', 'name'],
          code: 'invalid_type',
          message: 'must be a string'
        }
      ])
    })

    it('keeps object definitions without properties open', () => {
      const schema = {
        type: 'object',
        properties: { data: { $ref: '#data' } },
        definitions: { '#data': { type: 'object' } }
      }
      expect(validate(schema, { data: { any: 1 } })).toEqual([])
    })

    it('closes objects referencing open definitions when closed explicitly', () => {
      const sibling = {
        $ref: '#data',
        properties: { title: { type: 'string' } },
        additionalProperties: false,
        definitions: { '#data': { type: 'object' } }
      }
      const allOf = {
        type: 'object',
        additionalProperties: false,
        allOf: [
          { $ref: '#data' },
          { properties: { title: { type: 'string' } } }
        ],
        definitions: { '#data': { type: 'object' } }
      }
      const unevaluated = {
        $ref: '#data',
        properties: { title: { type: 'string' } },
        unevaluatedProperties: false,
        definitions: { '#data': { type: 'object' } }
      }
      const issue = [
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must NOT have unevaluated properties'
        }
      ]
      for (const schema of [sibling, allOf, unevaluated]) {
        expect(validate(schema, { title: 'Dune' })).toEqual([])
        expect(validate(schema, { title: 'Dune', extra: 1 })).toEqual(issue)
      }
    })

    it('validates recursive schemas', () => {
      const step: SchemaObject = {
        $ref: '#step',
        definitions: {
          '#step': {
            type: 'object',
            properties: { name: { type: 'text' } }
          }
        }
      }
      step.definitions['#step'].properties.substeps = {
        type: 'array',
        items: step
      }
      const data = { name: 'a', substeps: [{ name: 'b', substeps: [] }] }
      expect(validate(step, data)).toEqual([])
      expect(validate(step, { substeps: [{ substeps: [{ name: 1 }] }] }))
        .toEqual([
          {
            path: ['substeps', 0, 'substeps', 0, 'name'],
            code: 'invalid_type',
            message: 'must be a string'
          }
        ])
    })

    it('validates directly self-referencing schemas', () => {
      const step: SchemaObject = {
        type: 'object',
        properties: { name: { type: 'text' } }
      }
      step.properties.substeps = { type: 'array', items: step }
      expect(validate(step, { substeps: [{ name: 'b' }] })).toEqual([])
      expect(validate(step, { substeps: [{ size: 1 }] })).toHaveLength(1)
    })

    it('rejects nested definitions without a leading #', () => {
      expect(() =>
        convertSchema(
          { type: 'object', definitions: { year: { type: 'integer' } } },
          adapter
        )
      ).toThrow(
        `Invalid definition 'year', the name of nested Dito.js definitions ` +
        `must start with '#'.`
      )
    })

    it('rejects duplicate nested definitions with different schemas', () => {
      expect(() =>
        convertSchema(
          {
            type: 'object',
            definitions: { '#year': { type: 'integer' } },
            properties: {
              work: {
                type: 'object',
                definitions: { '#year': { type: 'string' } }
              }
            }
          },
          adapter
        )
      ).toThrow(
        `Invalid definition '#year', declared twice with different schemas.`
      )
    })

    it('rejects unknown definitions and external references', () => {
      expect(() => convertSchema({ $ref: '#year' }, adapter)).toThrow(
        `Unknown definition '#year'.`
      )
      expect(() =>
        convertSchema({ $ref: 'https://example.com/year.json' }, adapter)
      ).toThrow(`Unsupported reference 'https://example.com/year.json'.`)
    })
  })

  // The messages complete the admin's sentence `The ${label} field ${message}.`
  describe('messages', () => {
    it.for([
      [{ type: 'string' }, 1, 'invalid_type', 'must be a string'],
      [{ type: 'integer' }, 1.5, 'invalid_type', 'must be a whole number'],
      [{ type: 'array' }, {}, 'invalid_type', 'must be a list'],
      [{ type: 'object' }, [], 'invalid_type', 'must be an object'],
      [
        { type: ['integer', 'string', 'null'] },
        true,
        'invalid_union',
        'must be a whole number, a string or null'
      ],
      [{ type: 'string', minLength: 1 }, '', 'too_small', 'must not be empty'],
      [
        { type: 'string', maxLength: 1 },
        'ab',
        'too_big',
        'must be at most one character long'
      ],
      [
        { type: 'array', minItems: 2 },
        [1],
        'too_small',
        'must contain at least 2 items'
      ],
      [
        { type: 'array', maxItems: 2 },
        [1, 2, 3],
        'too_big',
        'must contain at most 2 items'
      ],
      [{ type: 'number', minimum: 0.5 }, 0, 'too_small', 'must be 0.5 or more'],
      [{ format: 'uri' }, 'here', 'invalid_format', 'must be a valid URL'],
      [{ format: 'uuid' }, '1', 'invalid_format', 'must be a valid UUID'],
      [
        { format: 'date-time' },
        '2026',
        'invalid_format',
        'must be a valid date and time'
      ],
      [
        { enum: [1, 2] },
        3,
        'invalid_value',
        'must be one of the allowed values'
      ],
      [{ const: 1 }, 3, 'invalid_value', 'must be equal to constant'],
      [
        { anyOf: [{ type: 'string' }, { type: 'integer' }] },
        true,
        'invalid_union',
        'must match a schema in anyOf'
      ]
    ] as const)(
      'reports %o with %o as %s: %s',
      ([schema, data, code, message]) => {
        expect(validate(schema, data)).toEqual([{ path: [], code, message }])
      }
    )

    it('words the issues of formats that have no messages', () => {
      expect(validate({ format: 'numeric' }, 'a')).toEqual([
        {
          path: [],
          code: 'invalid_union',
          message: 'must match a schema in anyOf'
        }
      ])
      expect(validate({ format: 'never' }, 'a')).toEqual([
        { path: [], code: 'custom', message: 'is invalid' }
      ])
    })

    it('reports missing keys as required', () => {
      const schema = {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title']
      }
      expect(validate(schema, {})).toEqual([
        { path: ['title'], code: 'invalid_type', message: 'is required' }
      ])
    })
  })

  it('rejects properties with the schema false', () => {
    expect(() =>
      convertSchema({ type: 'object', properties: { title: false } }, adapter)
    ).toThrow('Unsupported schema: false')
  })

  it('rejects unknown keywords', () => {
    expect(() =>
      convertSchema({ type: 'array', item: { type: 'string' } }, adapter)
    ).toThrow(`Unknown keyword 'item' in schema.`)
  })

  it('ignores the metadata of properties', () => {
    const schema = {
      type: 'integer',
      primary: true,
      unsigned: true,
      index: true,
      hidden: true,
      description: 'The id'
    }
    expect(validate(schema, 1)).toEqual([])
  })
})
