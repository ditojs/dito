import { vi } from 'vitest'
import {
  numberTraits,
  sourceTraits
} from '../../types/traits.ts'
import { defineType } from './types.ts'
import {
  getValueValidationErrors,
  getMatchingValidationErrors
} from './validation.ts'
import { getDataValidationErrors } from './data.ts'
import type { Schema } from '../types.ts'
import type { SchemaContext } from '../../../types/index.d.ts'

// `setupForm()` needs the admin's API, see `getFormSchemas()`:
vi.mock('./setup.ts', () => ({ setupForm: async (form: Schema) => form }))

// Define minimal types, as the actual type components can't be
// imported without a Vue SFC compiler:
const component = {}
defineType({ type: 'text', component })
defineType({ type: 'integer', component, ...numberTraits })
defineType({ type: 'section', component, defaultNested: false })
defineType({ type: 'panel', component, defaultNested: false })
defineType({ ...sourceTraits, type: 'list', component, sourceType: 'list' })
defineType({ type: 'object', component, sourceType: 'object' })

describe('getValueValidationErrors()', () => {
  it('returns no errors for valid values', () => {
    const validations = { required: true, range: [0, 2] }
    expect(getValueValidationErrors(1, validations)).toEqual([])
  })

  it('applies `required` only to empty values', () => {
    expect(getValueValidationErrors(null, { required: true })).toEqual([
      { message: 'is required' }
    ])
    expect(getValueValidationErrors('', { required: true })).toEqual([
      { message: 'is required' }
    ])
    expect(getValueValidationErrors(undefined, { required: true })).toEqual([
      { message: 'is required' }
    ])
    expect(getValueValidationErrors(0, { required: true })).toEqual([])
  })

  it('applies other validations only to non-empty values', () => {
    expect(getValueValidationErrors(null, { minimum: 1, email: true })).toEqual(
      []
    )
    expect(getValueValidationErrors('', { minimum: 1, email: true })).toEqual(
      []
    )
    expect(getValueValidationErrors(0, { minimum: 1 })).toEqual([
      { message: 'must be 1 or more' }
    ])
  })

  it('applies `minLength` to empty strings too', () => {
    expect(getValueValidationErrors('', { minLength: 1 })).toEqual([
      { message: 'must not be empty' }
    ])
    expect(getValueValidationErrors(null, { minLength: 1 })).toEqual([])
  })

  it('rejects empty arrays of required fields once, as required', () => {
    expect(
      getValueValidationErrors([], { required: true, minItems: 1 })
    ).toEqual([{ message: 'is required' }])
  })

  it('returns all errors, with messages without label prefix', () => {
    expect(
      getValueValidationErrors(1.5, { minimum: 2, integer: true })
    ).toEqual([
      { message: 'must be 2 or more' },
      { message: 'must be a whole number' }
    ])
    expect(getValueValidationErrors(5, { range: [1, 2] })).toEqual([
      { message: 'must be between 1 and 2' }
    ])
  })

  it('passes the other validations to the validators', () => {
    // Unchanged passwords are `undefined` and satisfy `required`:
    const validations = { required: true, password: true }
    expect(getValueValidationErrors(undefined, validations)).toEqual([])
    expect(getValueValidationErrors(null, validations)).toEqual([
      { message: 'is required' }
    ])
  })

  it('ignores unknown validations, warning once per name', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getValueValidationErrors('a', { unknown: true })).toEqual([])
    expect(getValueValidationErrors('b', { unknown: true })).toEqual([])
    expect(getValueValidationErrors('a', { misspelled: true })).toEqual([])
    expect(warn.mock.calls).toEqual([
      [`Unknown validator 'unknown' is ignored.`],
      [`Unknown validator 'misspelled' is ignored.`]
    ])
    warn.mockRestore()
  })
})

describe('getDataValidationErrors()', () => {
  const required = { message: 'is required' }

  it('returns `null` for valid data', () => {
    const schema = {
      fields: {
        title: { type: 'text', required: true }
      }
    }
    expect(getDataValidationErrors(schema, { title: 'Title' })).toBe(null)
  })

  it('validates the primitive values of lists with `wrapPrimitives`', () => {
    // The values are validated at the data paths of the items, where the
    // admin edits them, wrapped in objects under the `wrapPrimitives` key.
    const schema = {
      fields: {
        emails: {
          type: 'list',
          wrapPrimitives: 'email',
          form: {
            fields: { email: { type: 'text', required: true } }
          }
        }
      }
    }
    expect(
      getDataValidationErrors(schema, { emails: ['a@b.com', ''] })
    ).toEqual({ 'emails/1': [required] })
  })

  it('validates the panels of nested components with the data around them', () => {
    // The panels of components share the data of the schema that contains
    // the components, see `DitoContainer.panelEntries`.
    const schema = {
      fields: {
        chapters: {
          type: 'list',
          form: { fields: { title: { type: 'text' } } },
          panels: {
            meta: {
              type: 'panel',
              fields: { code: { type: 'text', required: true } }
            }
          }
        }
      }
    }
    expect(getDataValidationErrors(schema, { chapters: [], code: '' })).toEqual(
      { code: [required] }
    )
  })

  it('validates the components of panel components', () => {
    // Panels share the data of their schema, like unnested sections.
    const schema = {
      fields: {
        links: {
          type: 'panel',
          fields: { website: { type: 'text', required: true } }
        }
      }
    }
    expect(getDataValidationErrors(schema, { website: '' })).toEqual({
      website: [required]
    })
  })

  it('returns errors by data path, in the format of server errors', () => {
    const schema = {
      fields: {
        title: { type: 'text', required: true },
        count: { type: 'integer', minimum: 1 },
        note: { type: 'text' }
      }
    }
    expect(getDataValidationErrors(schema, { title: '', count: 0.5 })).toEqual({
      title: [required],
      count: [
        { message: 'must be 1 or more' },
        { message: 'must be a whole number' }
      ]
    })
  })

  it('validates lengths and item counts, and required lists', () => {
    const schema = {
      fields: {
        title: { type: 'text', maxLength: 5 },
        tags: { type: 'list', maxItems: 1, fields: {} },
        authors: { type: 'list', required: true, fields: {} }
      }
    }
    const data = { title: 'Emma, a novel', tags: [{}, {}], authors: [] }
    expect(getDataValidationErrors(schema, data)).toEqual({
      title: [{ message: 'must be at most 5 characters long' }],
      tags: [{ message: 'must contain at most one item' }],
      authors: [required]
    })
  })

  it('resolves the callbacks of data keywords per entry', () => {
    const schema = {
      fields: {
        books: {
          type: 'list',
          form: {
            type: 'form',
            fields: {
              authors: {
                type: 'list',
                required: ({ item }: SchemaContext) => item.published,
                maxItems: ({ item }: SchemaContext) => item.maxAuthors,
                fields: {}
              }
            }
          }
        }
      }
    }
    const data = {
      books: [
        { published: true, maxAuthors: 1, authors: [] },
        { published: false, maxAuthors: 1, authors: [{}, {}] },
        { published: false, maxAuthors: 2, authors: [] }
      ]
    }
    expect(getDataValidationErrors(schema, data)).toEqual({
      'books/0/authors': [required],
      'books/1/authors': [{ message: 'must contain at most one item' }]
    })
  })

  it('applies `minLength` to the empty values of string fields', () => {
    const schema = {
      fields: {
        code: { type: 'text', minLength: 1 },
        subtitle: { type: 'text', minLength: 1, nullable: true },
        note: { type: 'text' }
      }
    }
    const empty = { message: 'must not be empty' }
    expect(
      getDataValidationErrors(schema, { code: '', subtitle: null, note: '' })
    ).toEqual({ code: [empty] })
    expect(
      getDataValidationErrors(schema, { code: 'a', subtitle: '', note: '' })
    ).toEqual({ subtitle: [empty] })
  })

  it('prefixes errors with `dataPath`', () => {
    const schema = {
      fields: { title: { type: 'text', required: true } }
    }
    expect(
      getDataValidationErrors(schema, {}, { dataPath: 'items/0' })
    ).toEqual({
      'items/0/title': [required]
    })
  })

  it('validates tabs, panels and unnested components', () => {
    const schema = {
      fields: {
        section: {
          type: 'section',
          fields: { a: { type: 'text', required: true } }
        }
      },
      tabs: {
        tab: {
          type: 'tab',
          fields: { b: { type: 'text', required: true } }
        }
      },
      panels: {
        panel: {
          type: 'panel',
          fields: { c: { type: 'text', required: true } }
        }
      }
    }
    expect(getDataValidationErrors(schema, {})).toEqual({
      a: [required],
      b: [required],
      c: [required]
    })
  })

  it('validates the items of nested forms', () => {
    const schema = {
      fields: {
        items: {
          type: 'list',
          form: {
            type: 'form',
            fields: { title: { type: 'text', required: true } }
          }
        },
        object: {
          type: 'object',
          forms: {
            a: {
              type: 'form',
              fields: { a: { type: 'text', required: true } }
            },
            b: {
              type: 'form',
              fields: { b: { type: 'text', required: true } }
            }
          }
        }
      }
    }
    const data = {
      items: [{ title: 'Title' }, { title: null }],
      object: { type: 'b' }
    }
    expect(getDataValidationErrors(schema, data)).toEqual({
      'items/1/title': [required],
      'object/b': [required]
    })
  })

  it('skips components whose `if` is false', () => {
    const schema = {
      fields: {
        show: { type: 'text' },
        a: {
          type: 'text',
          required: true,
          if: ({ item }: SchemaContext) => item.show
        },
        section: {
          type: 'section',
          if: ({ item }: SchemaContext) => item.show,
          fields: { b: { type: 'text', required: true } }
        },
        items: {
          type: 'list',
          if: ({ item }: SchemaContext) => item.show,
          form: {
            type: 'form',
            fields: { c: { type: 'text', required: true } }
          }
        }
      },
      tabs: {
        tab: {
          type: 'tab',
          if: ({ item }: SchemaContext) => item.show,
          fields: { d: { type: 'text', required: true } }
        }
      }
    }
    const data = { items: [{}] }
    expect(getDataValidationErrors(schema, data)).toBe(null)
    expect(getDataValidationErrors(schema, { ...data, show: true })).toEqual({
      'a': [required],
      'b': [required],
      'items/0/c': [required],
      'd': [required]
    })
  })

  it('skips sources with their own resource', () => {
    const schema = {
      fields: {
        items: {
          type: 'list',
          resource: { path: 'items' },
          form: {
            type: 'form',
            fields: { title: { type: 'text', required: true } }
          }
        }
      }
    }
    expect(getDataValidationErrors(schema, { items: [{}] })).toBe(null)
  })

  it('validates the panels of sources with their own resource', () => {
    // The panels display the data that contains the sources.
    const schema = {
      fields: {
        items: {
          type: 'list',
          resource: { path: 'items' },
          form: {
            type: 'form',
            fields: { title: { type: 'text', required: true } }
          },
          panels: {
            info: {
              type: 'panel',
              fields: { note: { type: 'text', required: true } }
            }
          }
        }
      }
    }
    expect(getDataValidationErrors(schema, { items: [{}] })).toEqual({
      note: [required]
    })
  })

  it('validates components created by `fields()` callbacks', () => {
    const createComponents = ({ item }: SchemaContext) =>
      Object.fromEntries(
        item.fields.map((name: string) => [
          name,
          { type: 'text', required: true }
        ])
      )
    const schema = {
      fields: {
        values: {
          type: 'section',
          nested: true,
          fields: createComponents
        },
        address: { type: 'section', fields: createComponents }
      }
    }
    expect(
      getDataValidationErrors(schema, { fields: ['city'], values: {} })
    ).toEqual({
      'values/city': [required],
      'city': [required]
    })
  })

  it('validates formatted values', () => {
    const schema = {
      fields: {
        name: {
          type: 'text',
          required: true,
          formatValue: ({ value }: SchemaContext) => value?.trim()
        }
      }
    }
    expect(getDataValidationErrors(schema, { name: '  ' })).toEqual({
      name: [required]
    })
  })

  it('passes `rootData` and `dataPath` to callbacks', () => {
    const rootData = { strict: true }
    const schema = {
      fields: {
        name: {
          type: 'text',
          required: ({ rootItem, dataPath }: SchemaContext) => (
            rootItem.strict && dataPath === 'item/name'
          )
        }
      }
    }
    expect(
      getDataValidationErrors(schema, {}, { dataPath: 'item', rootData })
    ).toEqual({ 'item/name': [required] })
  })
})

describe('getMatchingValidationErrors()', () => {
  const required = [{ message: 'is required' }]
  const errors = {
    'title': required,
    'items/0/title': required,
    'items/1/name': required
  }

  it('matches data paths with functions', () => {
    expect(
      getMatchingValidationErrors(errors, dataPath => dataPath.length > 5)
    ).toEqual({
      'items/0/title': required,
      'items/1/name': required
    })
  })

  it('matches data paths with regular expressions', () => {
    expect(getMatchingValidationErrors(errors, /^items\/\d+\/title$/)).toEqual(
      { 'items/0/title': required }
    )
  })

  it('matches normalized data paths and arrays of them', () => {
    expect(getMatchingValidationErrors(errors, 'items[1].name')).toEqual({
      'items/1/name': required
    })
    expect(getMatchingValidationErrors(errors, ['title', 'items/1/name']))
      .toEqual({
        'title': required,
        'items/1/name': required
      })
  })

  it('matches data paths with wildcards', () => {
    expect(getMatchingValidationErrors(errors, 'items/*/title')).toEqual({
      'items/0/title': required
    })
    expect(getMatchingValidationErrors(errors, 'items.**')).toEqual({
      'items/0/title': required,
      'items/1/name': required
    })
    expect(getMatchingValidationErrors(errors, '**/name')).toEqual({
      'items/1/name': required
    })
    // `*` stands for one level, `**` for zero or more, or for what's inside
    // at the end:
    expect(getMatchingValidationErrors(errors, '*/title')).toBe(null)
    expect(getMatchingValidationErrors(errors, 'title/**')).toBe(null)
    expect(getMatchingValidationErrors(errors, '**/title')).toEqual({
      'title': required,
      'items/0/title': required
    })
    expect(getMatchingValidationErrors(errors, 'items/**/1/name')).toEqual({
      'items/1/name': required
    })
  })

  it('returns `null` if nothing matches', () => {
    expect(getMatchingValidationErrors(errors, 'name')).toBe(null)
    expect(getMatchingValidationErrors(null, /.*/)).toBe(null)
  })
})
