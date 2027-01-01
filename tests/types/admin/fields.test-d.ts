import { expectTypeOf, assertType, describe, it } from 'vitest'
import type {
  Fields,
  FormSchema,
  PanelSchema,
  SchemaContext,
  SectionSchema,
  View
} from '@ditojs/admin'
import type { Entry, Parent } from './fixtures.ts'

describe('fields and field', () => {
  it('accepts the fields of views, forms, sections and panels', () => {
    const fields: Fields<Entry> = { title: { type: 'text' } }
    assertType<View<Entry>>({ type: 'view', fields })
    assertType<FormSchema<Entry>>({ type: 'form', fields })
    assertType<SectionSchema<Entry>>({ type: 'section', fields })
    assertType<PanelSchema<Entry>>({ type: 'panel', fields })
  })

  it('accepts the field of views', () => {
    assertType<View<Entry>>({
      type: 'view',
      field: {
        type: 'list',
        form: { type: 'form', fields: { title: { type: 'text' } } }
      }
    })
  })

  it('types the items of the callbacks of fields', () => {
    assertType<View<Parent>>({
      type: 'view',
      fields: {
        entries: {
          type: 'list',
          fields: {
            title: {
              type: 'text',
              onChange({ item }) {
                expectTypeOf(item).toEqualTypeOf<Entry>()
              }
            }
          }
        }
      }
    })
  })

  it('accepts `fields()` callbacks in sections', () => {
    assertType<SectionSchema<Entry>>({
      type: 'section',
      fields: ({ item }) => {
        expectTypeOf(item.title).toBeString()
        return { title: { type: 'text' } }
      }
    })
  })

  it('accepts the fields of dialogs', () => {
    const context = {} as SchemaContext<Entry>
    assertType(
      context.showDialog({
        fields: { title: { type: 'text' } },
        buttons: { cancel: {} }
      })
    )
  })

  it('accepts the fields of custom filters', () => {
    assertType<View<Entry>>({
      type: 'view',
      field: {
        type: 'list',
        filters: { status: { fields: { status: { type: 'text' } } } }
      }
    })
  })
})

describe('fields of untyped values', () => {
  it('types the callbacks of fields in `any` and `unknown` values', () => {
    type Item = { title: string; data: any; meta: unknown }
    assertType<Fields<Item>>({
      data: {
        type: 'object',
        itemLabel: ({ item }) => item.name,
        disabled({ item }) {
          expectTypeOf(item).toEqualTypeOf<Item>()
          return !item.title
        },
        fields: {
          active: { type: 'switch', disabled: ({ rootItem }) => !rootItem.id }
        }
      },
      meta: {
        type: 'list',
        columns: { name: { render: ({ item }) => item.name } },
        form: {
          type: 'form',
          fields: { name: { type: 'text', if: ({ item }) => item.active } }
        }
      }
    })
    assertType<Fields<Item>>({
      data: {
        type: 'section',
        nested: true,
        fields: { name: { type: 'text', if: ({ item }) => item.active } }
      },
      meta: { type: 'panel', fields: { title: { type: 'text' } } }
    })
  })

  it('types the callbacks of fields in lists of `any`', () => {
    assertType<Fields<{ entries: any[] }>>({
      entries: {
        type: 'list',
        itemLabel: ({ item }) => item.name,
        fields: { name: { type: 'text', if: ({ item }) => item.active } }
      }
    })
    assertType<Fields<{ entries: any[] }>>({
      entries: { type: 'upload', render: ({ item }) => item.length }
    })
  })

  it('refuses `undefined` in records', () => {
    assertType<Fields<Record<string, unknown>>>({
      // @ts-expect-error
      title: undefined
    })
    assertType<Fields<{ id: number; [key: string]: unknown }>>({
      title: { type: 'text' }
    })
  })
})

describe('fields of lists with several types of items', () => {
  it('types the items as any of them', () => {
    type Image = { type: 'image'; url: string }
    type Text = { type: 'text'; text: string }
    assertType<Fields<{ blocks: (Image | Text)[] }>>({
      blocks: {
        type: 'list',
        itemLabel({ item }) {
          expectTypeOf(item.type).toEqualTypeOf<'image' | 'text'>()
          return item.type
        }
      }
    })
    assertType<Fields<{ flags: boolean[] }>>({
      flags: {
        type: 'list',
        wrapPrimitives: 'value',
        itemLabel({ item }) {
          expectTypeOf(item.value).toBeBoolean()
          return `${item.value}`
        }
      }
    })
  })
})
