import { z } from 'zod'
import {
  convertSchema,
  getImpliedType,
  getIssueMessage,
  type ConvertOptions
} from './schema.ts'

const options: ConvertOptions = {
  formats: {
    slug: z.string().regex(/^[a-z0-9-]+$/, 'must be a slug'),
    // Formats without messages of their own get the ones of the issues:
    numeric: z.union([z.number(), z.boolean()]),
    never: z.string().refine(() => false)
  },
  types: {
    Author: z.strictObject({ name: z.string() })
  }
}

// The issues of validating `data`, as the validation errors report them:
function validate(schema: unknown, data: unknown, extra?: ConvertOptions) {
  const result = convertSchema(schema, { ...options, ...extra }).safeParse(
    data,
    { error: getIssueMessage }
  )
  return result.success
    ? []
    : result.error.issues.map(({ path, code, message }) => ({
        path,
        code,
        message
      }))
}

function parse(schema: unknown, data: unknown, extra?: ConvertOptions) {
  return convertSchema(schema, { ...options, ...extra }).parse(data)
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

    it('accepts strings for the password type', () => {
      expect(validate({ type: 'password' }, 'open sesame')).toEqual([])
      expect(validate({ type: 'password' }, 1)).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a string' }
      ])
    })

    it('accepts buffers for the buffer type', () => {
      expect(validate({ type: 'buffer' }, Buffer.from('%PDF'))).toEqual([])
      expect(validate({ type: 'buffer' }, '%PDF')).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a buffer' }
      ])
    })

    it('validates the types that it receives by their names', () => {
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
    })

    it('rejects unknown types', () => {
      expect(() => convertSchema({ type: 'Editor' }, options)).toThrow(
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
    })

    it('compares enum values of objects by equality', () => {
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

    it('keeps type and sibling checks alongside enum', () => {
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
      expect(() => convertSchema({ type: 'number', range: [1] })).toThrow(
        'Invalid range: [1].'
      )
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
      expect(() => convertSchema({ type: 'number', decimals: -1 })).toThrow(
        'Invalid decimals: -1.'
      )
      expect(() => convertSchema({ type: 'number', decimals: '*' })).toThrow(
        'Invalid decimals: "*".'
      )
    })

    it('validates `pattern` as a string or a regular expression', () => {
      expect(validate({ pattern: '^\\p{Lu}+$' }, 'ÄB')).toEqual([])
      expect(validate({ pattern: /^[a-z]+$/i }, 'Dune')).toEqual([])
      expect(validate({ pattern: /^[a-z]+$/i }, 'Dune 2')).toEqual([
        {
          path: [],
          code: 'invalid_format',
          message: 'must match pattern "/^[a-z]+$/i"'
        }
      ])
      expect(() => convertSchema({ pattern: /a/g })).toThrow(
        `Invalid pattern: '/a/g'.`
      )
      expect(() => convertSchema({ keys: /a/y, values: true })).toThrow(
        `Invalid pattern: '/a/y'.`
      )
    })

    it('implies the type from the keywords', () => {
      expect(validate({ minLength: 1 }, 1)).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a string' }
      ])
      expect(validate({ range: [0, 1] }, '1')).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a number' }
      ])
      expect(validate({ items: { type: 'string' } }, {})).toEqual([
        { path: [], code: 'invalid_type', message: 'must be a list' }
      ])
      expect(validate({ properties: {} }, [])).toEqual([
        { path: [], code: 'invalid_type', message: 'must be an object' }
      ])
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
      expect(validate({ format: 'datetime' }, '2026-10-20')).toHaveLength(1)
      expect(
        validate({ format: 'datetime' }, '2026-10-20T14:30:00+02:00')
      ).toEqual([])
      expect(validate({ format: 'time' }, '14:30:00')).toEqual([])
      expect(validate({ format: 'time' }, '14:30:00Z')).toEqual([
        { path: [], code: 'invalid_format', message: 'must be a valid time' }
      ])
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
    })

    it('validates the formats it receives together with other checks', () => {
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

    it.for(['isbn', 'date-time', 'iso-time', 'empty', 'password'])(
      'rejects the unknown format %s',
      format => {
        expect(() => convertSchema({ format })).toThrow(
          `Unknown format '${format}'.`
        )
      }
    )
  })

  describe('required', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string', required: true },
        year: { type: 'integer' }
      }
    }

    it(`rejects missing, null and empty values`, () => {
      const issue = {
        path: ['title'],
        code: 'custom',
        message: 'is required'
      }
      expect(validate(schema, {})).toEqual([issue])
      expect(validate(schema, { title: null })).toEqual([issue])
      expect(validate(schema, { title: '' })).toEqual([issue])
    })

    it('rejects null for nullable required values', () => {
      const schema = { type: 'string', nullable: true, required: true }
      expect(validate(schema, null)).toEqual([
        { path: [], code: 'custom', message: 'is required' }
      ])
    })

    it('rejects lists of required keys', () => {
      expect(() => convertSchema({ ...schema, required: ['title'] })).toThrow(
        `Invalid required: '["title"]'.`
      )
    })

    it('validates only the given properties in patches', () => {
      expect(validate(schema, {}, { patch: true })).toEqual([])
      expect(validate(schema, { title: '' }, { patch: true })).toEqual([
        { path: ['title'], code: 'custom', message: 'is required' }
      ])
    })

    it('keeps required properties on nested objects during patches', () => {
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
          message: 'must not contain the key "year"'
        }
      ])
    })

    it(`names all the keys that objects don't hold`, () => {
      const schema = { properties: { title: { type: 'string' } } }
      expect(validate(schema, { title: 'Dune', a: 1, b: 2, c: 3 })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must not contain the keys "a", "b" and "c"'
        }
      ])
    })

    it('rejects `values: false` and empty `keys`', () => {
      expect(() => convertSchema({ values: false })).toThrow(
        `Invalid values: 'false'.`
      )
      expect(() => convertSchema({ keys: [], values: true })).toThrow(
        `Invalid keys: '[]'.`
      )
    })

    it('keeps objects without properties open', () => {
      expect(validate({ type: 'object' }, { title: 'Dune' })).toEqual([])
    })

    it('validates the other keys with `values`', () => {
      const schema = {
        type: 'object',
        properties: { type: { type: 'string', required: true } },
        values: { type: 'number' }
      }
      expect(validate(schema, { type: 'reverb', wet: 0.5 })).toEqual([])
      expect(validate(schema, { type: 'reverb', wet: '0.5' })).toEqual([
        { path: ['wet'], code: 'invalid_type', message: 'must be a number' }
      ])
      expect(
        validate({ ...schema, values: true }, { type: 'reverb', wet: '0.5' })
      ).toEqual([])
    })

    it('validates maps with `keys` and `values`', () => {
      const axes = { keys: '^\\w{4}$', values: { type: 'number' } }
      expect(validate(axes, { wght: 400, wdth: 100 })).toEqual([])
      expect(validate({ ...axes, keys: /^[A-Z]{4}$/i }, { WGHT: 400 }))
        .toEqual([])
      expect(validate(axes, { weight: 400 })).toEqual([
        {
          path: ['weight'],
          code: 'invalid_key',
          message: 'is not an allowed key'
        }
      ])
      expect(validate(axes, { wght: 'bold' })).toEqual([
        { path: ['wght'], code: 'invalid_type', message: 'must be a number' }
      ])
      const layout = { keys: ['all', 'mobile'], values: { type: 'number' } }
      expect(validate(layout, { mobile: 1 })).toEqual([])
      expect(validate(layout, { desktop: 1 })).toEqual([
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must not contain the key "desktop"'
        }
      ])
      expect(validate({ values: { type: 'string' } }, { a: 'b' })).toEqual([])
    })

    it('rejects keys next to properties', () => {
      expect(() =>
        convertSchema({ keys: '^a', properties: { a: { type: 'string' } } })
      ).toThrow(`Invalid keys: '"^a"'.`)
    })

    it('validates nullable objects', () => {
      const schema = {
        type: 'object',
        nullable: true,
        properties: { title: { type: 'string' } }
      }
      expect(validate(schema, null)).toEqual([])
    })
  })

  describe('arrays', () => {
    it('validates items', () => {
      const schema = { type: 'array', items: { type: 'integer' } }
      expect(validate(schema, [1, 2])).toEqual([])
      expect(validate(schema, [1, 'a'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
    })

    it('validates fixed-length tuples', () => {
      const schema = { tuple: [{ type: 'integer' }, { type: 'integer' }] }
      expect(validate(schema, [1, 2])).toEqual([])
      expect(validate(schema, [1])).toEqual([
        {
          path: [],
          code: 'too_small',
          message: 'must contain at least 2 items'
        }
      ])
      expect(validate(schema, [1, 2, 3])).toEqual([
        {
          path: [],
          code: 'too_big',
          message: 'must contain at most 2 items'
        }
      ])
      expect(validate(schema, [1, 'a'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
    })

    it('validates tuples with the rest of their items', () => {
      const schema = { tuple: [{ type: 'string' }], items: { type: 'integer' } }
      expect(validate(schema, ['a', 1, 2])).toEqual([])
      expect(validate(schema, ['a', 'b'])).toEqual([
        { path: [1], code: 'invalid_type', message: 'must be a whole number' }
      ])
    })

    it('rejects lengths next to tuples', () => {
      const tuple = [{ type: 'string' }]
      expect(() => convertSchema({ tuple, minItems: 1 })).toThrow(
        `Invalid minItems next to tuple: '1'.`
      )
      expect(() => convertSchema({ tuple, maxItems: 2 })).toThrow(
        `Invalid maxItems next to tuple: '2'.`
      )
    })

    it('keeps the required properties of items in patches', () => {
      const schema = {
        type: 'array',
        items: { properties: { title: { type: 'string', required: true } } }
      }
      expect(validate(schema, [{}], { patch: true })).toEqual([
        { path: [0, 'title'], code: 'custom', message: 'is required' }
      ])
    })
  })

  describe('unions', () => {
    const schema = { union: [{ type: 'number' }, { enum: ['auto'] }] }

    it('accepts the values of any of the schemas', () => {
      expect(validate(schema, 12)).toEqual([])
      expect(validate(schema, 'auto')).toEqual([])
      expect(validate(schema, 'none')).toEqual([
        {
          path: [],
          code: 'invalid_union',
          message: 'must be one of the allowed values'
        }
      ])
    })

    it('applies the keywords next to it', () => {
      expect(validate({ ...schema, nullable: true }, null)).toEqual([])
      expect(validate({ ...schema, required: true }, null)).toEqual([
        { path: [], code: 'custom', message: 'is required' }
      ])
    })
  })

  describe('variants', () => {
    const text = { properties: { content: { type: 'string' } } }
    const schema = {
      type: 'object',
      properties: {
        type: { type: 'string', required: true },
        target: { type: 'string', enum: ['all', 'mobile'] }
      },
      variants: {
        heading: text,
        caption: text,
        image: {
          properties: { url: { type: 'string', required: true } }
        }
      }
    }

    it('picks the variant by its tag, with the shared properties', () => {
      expect(validate(schema, { type: 'heading', content: 'Dune' })).toEqual([])
      expect(validate(schema, { type: 'caption', target: 'all' })).toEqual([])
      expect(validate(schema, { type: 'image', url: 'dune.jpg' })).toEqual([])
      expect(validate(schema, { type: 'image', content: 'Dune' })).toEqual([
        { path: ['url'], code: 'custom', message: 'is required' },
        {
          path: [],
          code: 'unrecognized_keys',
          message: 'must not contain the key "content"'
        }
      ])
      expect(validate(schema, { type: 'image', target: 'tv', url: 'a' }))
        .toEqual([
          {
            path: ['target'],
            code: 'invalid_value',
            message: 'must be one of the allowed values'
          }
        ])
    })

    it('reports unknown and missing tags', () => {
      expect(validate(schema, { type: 'video' })).toEqual([
        {
          path: ['type'],
          code: 'invalid_union',
          message: 'must be one of the allowed values'
        }
      ])
      expect(validate(schema, {})).toEqual([
        { path: ['type'], code: 'invalid_union', message: 'is required' }
      ])
      expect(validate(schema, 'heading')).toEqual([
        { path: [], code: 'invalid_type', message: 'must be an object' }
      ])
    })

    it('reads the tag from `discriminator`', () => {
      const edition = {
        discriminator: 'format',
        variants: {
          print: { properties: { pages: { type: 'integer' } } },
          audio: { properties: { minutes: { type: 'integer' } } }
        }
      }
      expect(validate(edition, { format: 'audio', minutes: 60 })).toEqual([])
      expect(validate(edition, { format: 'audio', pages: 60 })).toHaveLength(1)
      expect(() =>
        convertSchema({ ...edition, discriminator: { propertyName: 'format' } })
      ).toThrow(
        `Invalid discriminator: '{"propertyName":"format"}', name the tag ` +
        'property with a string.'
      )
      expect(() => convertSchema({ ...edition, discriminator: '' })).toThrow(
        `Invalid discriminator: '""', name the tag ` +
        'property with a string.'
      )
    })

    it('keeps the tag required in patches', () => {
      expect(validate(schema, {}, { patch: true })).toEqual([
        { path: ['type'], code: 'invalid_union', message: 'is required' }
      ])
      expect(validate(schema, { type: 'image' }, { patch: true })).toEqual([])
    })

    it('keeps the required properties of nested variants in patches', () => {
      const page = { properties: { cover: schema } }
      expect(
        validate(page, { cover: { type: 'image' } }, { patch: true })
      ).toEqual([
        { path: ['cover', 'url'], code: 'custom', message: 'is required' }
      ])
    })

    it('accepts functions that return variants', () => {
      const image = () => ({
        properties: { url: { type: 'string', required: true } }
      })
      const figure = { variants: { image } }
      expect(validate(figure, { type: 'image', url: 'a.png' })).toEqual([])
      expect(validate(figure, { type: 'image' })).toEqual([
        { path: ['url'], code: 'custom', message: 'is required' }
      ])
      expect(() => convertSchema({ variants: { image: () => true } })).toThrow(
        `Invalid variant: 'true'.`
      )
    })
  })

  describe('functions', () => {
    it('validates the schemas that functions return, also recursive ones', () => {
      const item = {
        type: 'object',
        properties: {
          title: { type: 'string', required: true },
          items: { type: 'array', items: () => item }
        }
      }
      expect(
        validate(item, { title: 'A', items: [{ title: 'B', items: [] }] })
      ).toEqual([])
      expect(validate(item, { title: 'A', items: [{ items: [] }] })).toEqual([
        {
          path: ['items', 0, 'title'],
          code: 'custom',
          message: 'is required'
        }
      ])
    })

    it('validates the schemas that factories return, also recursive ones', () => {
      const node = () => ({
        type: 'object',
        properties: {
          name: { type: 'string', required: true },
          children: { type: 'array', items: node }
        }
      })
      expect(
        validate(node, { name: 'a', children: [{ name: 'b', children: [] }] })
      ).toEqual([])
      expect(validate(node, { name: 'a', children: [{}] })).toEqual([
        {
          path: ['children', 0, 'name'],
          code: 'custom',
          message: 'is required'
        }
      ])
    })

    it('reads required and default from the schemas that they return', () => {
      const title = { type: 'string', default: 'Untitled' }
      const schema = { properties: { title: () => title } }
      expect(parse(schema, {})).toEqual({ title: 'Untitled' })
    })
  })

  describe('composed schemas', () => {
    // A page of nested blocks, as content editors store them: variants that
    // contain themselves, with shared properties, values per screen size,
    // open settings, and values of several types.
    const sizes = {
      keys: ['all', 'small', 'large'],
      values: { type: 'number' }
    }
    const block = {
      type: 'object',
      properties: {
        id: { type: 'string', required: true },
        spacing: sizes
      },
      variants: {
        text: {
          properties: {
            text: { type: 'string' },
            axes: { keys: '^[a-z]{4}$', values: { type: 'number' } }
          }
        },
        media: {
          properties: {
            height: { union: [{ type: 'number' }, { enum: ['auto'] }] },
            settings: { type: 'object', properties: {}, values: true },
            ratio: { tuple: [{ type: 'integer' }, { type: 'integer' }] }
          }
        },
        group: {
          properties: { blocks: { type: 'array', items: () => block } }
        }
      }
    }
    const page = {
      type: 'object',
      properties: { blocks: { type: 'array', items: block } }
    }

    it('accepts the data of all its parts', () => {
      const data = {
        blocks: [
          {
            id: 'a',
            type: 'group',
            spacing: { all: 8, large: 16 },
            blocks: [
              { id: 'b', type: 'text', text: 'Hi', axes: { wght: 700 } },
              {
                id: 'c',
                type: 'media',
                height: 'auto',
                settings: { loop: true },
                ratio: [16, 9]
              }
            ]
          }
        ]
      }
      expect(parse(page, data)).toEqual(data)
    })

    it('reports the issues of nested parts at their paths', () => {
      const group = (block: object) => ({
        blocks: [{ id: 'a', type: 'group', blocks: [{ id: 'b', ...block }] }]
      })
      const path = ['blocks', 0, 'blocks', 0]
      expect(
        validate(page, group({ type: 'text', axes: { weight: 700 } }))
      ).toEqual([
        {
          path: [...path, 'axes', 'weight'],
          code: 'invalid_key',
          message: 'is not an allowed key'
        }
      ])
      expect(
        validate(page, group({ type: 'media', spacing: { medium: 4 } }))
      ).toEqual([
        {
          path: [...path, 'spacing'],
          code: 'unrecognized_keys',
          message: 'must not contain the key "medium"'
        }
      ])
      expect(validate(page, group({ type: 'media', height: 'none' }))).toEqual(
        [
          {
            path: [...path, 'height'],
            code: 'invalid_union',
            message: 'must be one of the allowed values'
          }
        ]
      )
      expect(validate(page, group({ type: 'media', ratio: [16] }))).toEqual([
        {
          path: [...path, 'ratio'],
          code: 'too_small',
          message: 'must contain at least 2 items'
        }
      ])
    })
  })

  describe('validate', () => {
    it('receives the data and the context', () => {
      const received: unknown[] = []
      const schema = {
        type: 'string',
        validate(params: unknown) {
          received.push(params)
        }
      }
      validate(schema, 'Dune', { context: { app: 'app' } })
      expect(received).toEqual([{ app: 'app', data: 'Dune' }])
    })
  })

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
        { format: 'datetime' },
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
      [{ enum: [1] }, 3, 'invalid_value', 'must be 1']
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
          message: 'must be one of the allowed values'
        }
      ])
      expect(validate({ format: 'never' }, 'a')).toEqual([
        { path: [], code: 'custom', message: 'is invalid' }
      ])
    })
  })

  describe('getImpliedType()', () => {
    it('implies the types of keywords, also of functions', () => {
      expect(getImpliedType({ values: true })).toBe('object')
      expect(getImpliedType(() => ({ tuple: [] }))).toBe('array')
      expect(getImpliedType({ enum: ['a'] })).toBe(null)
    })

    it('implies the type that all schemas of a union share', () => {
      const object = { properties: {} }
      expect(getImpliedType({ union: [object, () => object] })).toBe('object')
      expect(
        getImpliedType({ union: [{ type: 'string' }, { minLength: 1 }] })
      ).toBe('string')
      expect(getImpliedType({ union: [{ type: 'string' }, object] })).toBe(
        null
      )
      expect(
        getImpliedType({ union: [{ type: 'number' }, { enum: ['a'] }] })
      ).toBe(null)
    })
  })

  it('rejects schemas that are not objects', () => {
    expect(() =>
      convertSchema({ type: 'object', properties: { title: true } })
    ).toThrow(`Invalid schema: 'true'.`)
  })

  it.for([
    '$ref',
    '$id',
    'definitions',
    'allOf',
    'anyOf',
    'oneOf',
    'by',
    'const',
    'prefixItems',
    'additionalProperties',
    'unevaluatedProperties',
    'patternProperties',
    'multipleOf',
    'instanceof',
    'title',
    'description',
    '$comment',
    'examples',
    'item'
  ])('rejects the unknown keyword %s', keyword => {
    expect(() => convertSchema({ type: 'string', [keyword]: 1 })).toThrow(
      `Unknown keyword '${keyword}' in schema.`
    )
  })

  it('ignores the facts that models and migrations read', () => {
    const schema = {
      type: 'integer',
      primary: true,
      unsigned: true,
      index: true,
      hidden: true
    }
    expect(validate(schema, 1)).toEqual([])
  })
})
