import { describe, expectTypeOf, it } from 'vitest'
import { defineField, defineForm, defineView } from '@ditojs/admin'
import type {
  ColorSchema,
  Field,
  FormSchema,
  SchemaByType,
  View
} from '@ditojs/admin'
import type { Entry, Parent } from './fixtures.ts'

describe('defineView()', () => {
  it('types the items of single-field views', () => {
    const form = defineForm<Entry>({
      type: 'form',
      fields: { title: { type: 'text' } }
    })
    const view = defineView<Entry>({
      type: 'view',
      field: {
        type: 'list',
        itemLabel({ item }) {
          expectTypeOf(item.title).toBeString()
          return item.title
        },
        form
      }
    })
    expectTypeOf(view).toEqualTypeOf<View<Entry>>()
  })

  it('accepts imported forms', () => {
    const importForm = async () => ({
      entryForm: defineForm<Entry>({ type: 'form', fields: {} })
    })
    defineView<Entry>({
      type: 'view',
      field: { type: 'list', form: importForm }
    })
    defineView({ type: 'view', field: { type: 'list', form: importForm } })
  })

  it('rejects forms of other items', () => {
    const form = defineForm<Parent>({ type: 'form', fields: {} })
    // @ts-expect-error FormSchema<Parent> isn't a form of entries.
    defineView<Entry>({ type: 'view', field: { type: 'list', form } })
  })

  it('accepts menus', () => {
    const entries = defineView<Entry>({ type: 'view', fields: {} })
    defineView({ type: 'menu', label: 'Content', items: { entries } })
  })
})

describe('defineForm()', () => {
  it('types the item of callbacks', () => {
    const form = defineForm<Entry>({
      type: 'form',
      label({ item }) {
        expectTypeOf(item.title).toBeString()
        return item.title
      },
      fields: { title: { type: 'text' } }
    })
    expectTypeOf(form).toEqualTypeOf<FormSchema<Entry>>()
  })

  it('leaves the item untyped without `$Item`', () => {
    const form = defineForm({
      type: 'form',
      label({ item }) {
        expectTypeOf(item.name).toBeAny()
        return item.name
      },
      fields: { title: { type: 'text' } }
    })
    expectTypeOf(form).toEqualTypeOf<FormSchema>()
  })

  it('rejects unknown options', () => {
    defineForm({
      type: 'form',
      fields: {
        // @ts-expect-error It's `required`.
        title: { type: 'text', requird: true }
      }
    })
  })
})

describe('defineField()', () => {
  it('defines fields that forms share and extend', () => {
    const color = defineField({ type: 'color', label: 'Color' })
    expectTypeOf(color).toEqualTypeOf<ColorSchema>()
    expectTypeOf(color).toExtend<Field>()
    defineForm({
      type: 'form',
      fields: { color, background: { ...color, label: 'Background' } }
    })
  })

  it('defines fields that can be spread together', () => {
    const title = defineField({ type: 'text', label: 'Title' })
    const subtitle = defineField({ type: 'text', label: 'Subtitle' })
    const pages = defineField({ type: 'number', label: 'Pages' })
    const color = defineField({ type: 'color', label: 'Color' })
    const field = { ...title, ...subtitle, ...pages, ...color }
    expectTypeOf(field.type).toEqualTypeOf<'color'>()
  })

  it('types the item of callbacks', () => {
    defineField<Entry>({
      type: 'text',
      visible({ item }) {
        expectTypeOf(item.title).toBeString()
        return item.title !== ''
      }
    })
  })

  it('returns the schema of the type given next to `$Item`', () => {
    const title = defineField<Entry, 'text'>({ type: 'text' })
    expectTypeOf(title).toEqualTypeOf<SchemaByType<Entry>['text']>()
    defineForm<Entry>({ type: 'form', fields: { title } })
  })

  it('returns fields that forms accept with only `$Item`', () => {
    const title = defineField<Entry>({ type: 'text' })
    expectTypeOf(title).toExtend<Field<Entry>>()
    defineForm<Entry>({ type: 'form', fields: { title } })
    type Event = { id: number; isOpen: boolean; date: Date }
    defineForm<Event>({
      type: 'form',
      fields: {
        id: defineField<Event>({ type: 'number' }),
        isOpen: defineField<Event>({ type: 'switch' }),
        date: defineField<Event, 'date'>({ type: 'date' })
      }
    })
  })

  it('defines panels by their type', () => {
    const panel = defineField({ type: 'panel', fields: {} })
    defineForm({ type: 'form', panels: { panel } })
    defineField<Entry, 'panel'>({ type: 'panel', fields: {} })
  })

  it('rejects unknown options', () => {
    // @ts-expect-error It's `label`.
    defineField({ type: 'color', lable: 'Color' })
  })
})
