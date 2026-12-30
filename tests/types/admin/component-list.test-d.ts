import { expectTypeOf, assertType, describe, it } from 'vitest'
import type {
  Fields,
  FormSchema,
  ListSchema,
  ObjectSchema,
  ColumnSchema,
  SchemaContext
} from '@ditojs/admin'
import type { Entry, Parent } from './fixtures.ts'

describe('ListSchema', () => {
  it('accepts form fields typed against $Item', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      form: {
        type: 'form',
        fields: {
          title: { type: 'text' }
        }
      }
    })
  })

  it('accepts the limits of its items', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      minItems: 1,
      maxItems: ({ item }) => (item.title ? 10 : 5)
    })
  })

  it('accepts classes of columns as strings and objects', () => {
    assertType<ColumnSchema<Entry>>({ class: 'wide' })
    assertType<ColumnSchema<Entry>>({ class: { wide: true } })
  })

  it('accepts columns as a record of ColumnSchema', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      columns: {
        title: {
          label: 'Title',
          sortable: true,
          defaultSort: true
        } satisfies ColumnSchema<Entry>
      }
    })
  })

  it('types the item of `if` in columns as the one that holds the list', () => {
    assertType<ListSchema<Entry, Parent>>({
      type: 'list',
      columns: {
        title: {
          if({ item }) {
            expectTypeOf(item).toEqualTypeOf<Parent>()
            return true
          }
        }
      }
    })
  })

  it('accepts loaded forms', () => {
    const book = { type: 'form' as const, fields: {} }
    assertType<ListSchema<Entry>>({
      type: 'list',
      forms: () => Promise.resolve({ book })
    })
    assertType<ListSchema<Entry>>({
      type: 'list',
      forms: Promise.resolve({ default: { book } })
    })
    assertType<ListSchema<Entry>>({
      type: 'list',
      forms: { book: () => Promise.resolve({ default: book }) }
    })
    assertType<ListSchema<Entry>>({
      type: 'list',
      // @ts-expect-error - views aren't forms
      forms: Promise.resolve({ book: { type: 'view' as const } })
    })
  })

  it('accepts form labels in item labels', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel: ({ formLabel }) => ({ text: formLabel, suffix: '*' })
    })
  })

  it('accepts item labels and scopes without a result', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel: ({ item }) => item.title || null,
      scopes: {
        mine: { filter: ({ user }) => (user ? { author: user.id } : null) }
      }
    })
  })

  it('column render callback receives typed value', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      columns: {
        title: {
          render({ value }) {
            expectTypeOf(value).not.toBeAny()
            expectTypeOf(value).toBeString()
            return value
          }
        }
      }
    })
  })

  it('accepts numbers as render() results', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      columns: { id: { render: ({ value }) => value } },
      render: ({ item }) => item.id
    })
  })

  it('accepts columns as an array of item keys', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      columns: ['title', 'id']
    })
  })

  it('rejects unknown keys in columns array', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      // @ts-expect-error 'missing' is not a key of Entry
      columns: ['title', 'missing']
    })
  })

  it('accepts creatable as boolean or callback', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      creatable: true
    })

    assertType<ListSchema<Entry, Parent>>({
      type: 'list',
      creatable(ctx) {
        expectTypeOf(ctx).not.toBeAny()
        expectTypeOf(ctx).toMatchTypeOf<SchemaContext<Parent>>()
        expectTypeOf(ctx.item.title).toBeString()
        return true
      }
    })
  })

  it('types list correctly inside Fields', () => {
    assertType<Fields<Parent>>({
      entries: {
        type: 'list',
        form: {
          type: 'form',
          fields: {
            title: { type: 'text' }
          }
        } satisfies FormSchema<Entry>
      }
    })
  })

  it('rejects wrong form type via typed variable', () => {
    const parentForm: FormSchema<Parent> = {
      type: 'form',
      fields: {
        title: { type: 'text' },
        entries: { type: 'list' }
      }
    }

    assertType<ListSchema<Entry>>({
      type: 'list',
      // @ts-expect-error FormSchema<Parent> isn't a ResolvableForm<Entry>
      form: parentForm
    })
  })

  it('accepts draggable as SchemaValue', () => {
    assertType<ListSchema<Entry, Parent>>({
      type: 'list',
      draggable(ctx) {
        expectTypeOf(ctx).not.toBeAny()
        expectTypeOf(ctx).toMatchTypeOf<SchemaContext<Parent>>()
        return true
      }
    })
  })

  it('accepts scopes as string array or object', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      scopes: ['active', 'archived']
    })

    assertType<ListSchema<Entry>>({
      type: 'list',
      scopes: {
        active: {
          label: 'Active',
          filter: { active: true },
          order: 'title desc',
          defaultScope: true
        },
        archived: 'Archived'
      }
    })

    assertType<ListSchema<Entry, Parent>>({
      type: 'list',
      scopes: {
        mine: {
          label: 'Mine',
          filter(ctx) {
            expectTypeOf(ctx).not.toBeAny()
            expectTypeOf(ctx).toMatchTypeOf<SchemaContext<Parent>>()
            return { author: ctx.user?.id }
          }
        }
      }
    })
  })

  it('accepts itemLabel as string, callback, or false', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel: 'title'
    })

    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel: false
    })

    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel({ item }) {
        expectTypeOf(item).not.toBeAny()
        expectTypeOf(item.title).toBeString()
        return item.title
      }
    })
  })

  it('accepts mutate', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      mutate: true
    })
  })

  it(`accepts collapsible: 'all'`, () => {
    assertType<ListSchema<Entry>>({ type: 'list', collapsible: 'all' })
    assertType<ListSchema<Entry>>({
      type: 'list',
      collapsible: ({ item }) => (item.title ? 'all' : false)
    })
    // @ts-expect-error: Only lists expand and collapse all items.
    assertType<ObjectSchema<Entry>>({ type: 'object', collapsible: 'all' })
  })

  it('accepts wrapPrimitives as the key of wrapped values', () => {
    assertType<ListSchema<Entry>>({
      type: 'list',
      wrapPrimitives: 'value'
    })
    // @ts-expect-error: wrapPrimitives is the key, not a flag
    assertType<ListSchema<Entry>>({ type: 'list', wrapPrimitives: true })
  })

  it('types forms of primitive lists against the wrapped values', () => {
    assertType<Fields<{ prices: number[] }>>({
      prices: {
        type: 'list',
        wrapPrimitives: 'price',
        form: {
          type: 'form',
          fields: { price: { type: 'number' } }
        }
      }
    })
  })
})
