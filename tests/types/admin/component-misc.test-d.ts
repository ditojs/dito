import { expectTypeOf, assertType, describe, it } from 'vitest'
import { defineEmits } from 'vue'
import { html } from '@ditojs/utils'
import type {
  MenuSchema,
  UploadSchema,
  TextareaSchema,
  View,
  NumberSchema,
  FormSchema,
  CustomComponentProps,
  CustomComponentEmits,
  FieldSchemaBase,
  SchemaContext
} from '@ditojs/admin'
import type { Entry } from './fixtures.ts'

describe('Schemas with callbacks', () => {
  it('accepts callbacks for the settings of uploads and lines', () => {
    assertType<UploadSchema<Entry>>({
      type: 'upload',
      multiple: ({ item }) => !!item.title,
      extensions: () => ['png'],
      accept: () => 'image/png',
      maxSize: () => '1MB'
    })
    assertType<TextareaSchema<Entry>>({ type: 'textarea', lines: () => 4 })
  })
})

describe('MenuSchema', () => {
  it('accepts menu with items containing views', () => {
    assertType<MenuSchema<Entry>>({
      type: 'menu',
      label: 'Main Menu',
      name: 'mainMenu',
      items: {
        entries: {
          type: 'view',
          field: {
            type: 'list',
            form: {
              type: 'form',
              fields: {
                title: { type: 'text' }
              }
            }
          }
        }
      }
    })
  })

  it('accepts items as an array of imports or a function', () => {
    const books = Promise.resolve({ books: { type: 'view' as const } })
    assertType<MenuSchema<Entry>>({ type: 'menu', items: [books] })
    assertType<MenuSchema<Entry>>({ type: 'menu', items: () => [books] })
  })

  it('accepts items that are modules with one view', () => {
    const books = Promise.resolve({ books: { type: 'view' as const } })
    assertType<MenuSchema<Entry>>({ type: 'menu', items: { books } })
    assertType<MenuSchema<Entry>>({
      type: 'menu',
      items: { books: () => books }
    })
    assertType<MenuSchema<Entry>>({
      type: 'menu',
      items: () => Promise.resolve({ default: [books] })
    })
  })

  it('accepts a condition and a path', () => {
    assertType<View<Entry>>({
      type: 'menu',
      if: ({ user }) => !!user?.hasRole('editor'),
      path: 'catalog',
      items: {}
    })
  })

  it('View union accepts both ViewSchema and MenuSchema', () => {
    const viewSchema: View<Entry> = {
      type: 'view',
      fields: {
        title: { type: 'text' }
      }
    }

    const menuSchema: View<Entry> = {
      type: 'menu',
      label: 'Group',
      items: {
        sub: {
          type: 'view',
          fields: {
            title: { type: 'text' }
          }
        }
      }
    }

    assertType<View<Entry>>(viewSchema)
    assertType<View<Entry>>(menuSchema)
  })
})

describe('TextareaSchema', () => {
  it('accepts the limits of its text', () => {
    assertType<TextareaSchema<Entry>>({
      type: 'textarea',
      minLength: 10,
      maxLength: 1000,
      pattern: '^\\S'
    })
    assertType<TextareaSchema<Entry>>({ type: 'textarea', pattern: /^\S/u })
  })
})

describe('NumberSchema', () => {
  it('accepts minimum, maximum, step, decimals', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      minimum: 0,
      maximum: 100,
      step: 0.5,
      decimals: 2
    })
  })

  it('accepts range as tuple', () => {
    assertType<NumberSchema<Entry>>({
      type: 'integer',
      range: [0, 100]
    })
  })

  it('accepts validate callbacks that return booleans or messages', () => {
    assertType<NumberSchema<Entry>>({
      type: 'integer',
      validate: ({ value, item }) => value !== 0 || `${item.title} is empty`
    })
    assertType<TextareaSchema<Entry>>({
      type: 'textarea',
      validate: () => {}
    })
    assertType<NumberSchema<Entry>>({
      type: 'integer',
      // @ts-expect-error Messages are strings:
      validate: () => 1
    })
  })
})

describe('SchemaAffixMixin (prefix/suffix)', () => {
  it('accepts prefix as string', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      prefix: '$'
    })
  })

  it('accepts prefix as array of SchemaAffix objects', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      prefix: [
        { type: 'icon', name: 'currency' },
        { type: 'text', text: '$' },
        html`<b>€</b>`,
        { text: html`<b>£</b>`, as: 'span' }
      ]
    })
  })

  it('accepts spinners and components as affixes', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      suffix: [
        { type: 'spinner', size: '12px', color: 'gray' },
        { type: 'component', component: {}, props: { unit: 'kg' } }
      ]
    })
  })

  it('rejects affixes without content', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      // @ts-expect-error - icons are given by `name`.
      prefix: { type: 'icon', text: 'currency' }
    })
  })

  it('accepts suffix with conditional if callback', () => {
    assertType<NumberSchema<Entry>>({
      type: 'number',
      suffix: {
        text: '%',
        if({ item }) {
          expectTypeOf(item).not.toBeAny()
          return item.id > 0
        }
      }
    })
  })
})

describe('ClipboardConfig', () => {
  it('accepts copy/paste callbacks on a form', () => {
    assertType<FormSchema<Entry>>({
      type: 'form',
      clipboard: {
        copy(context) {
          expectTypeOf(context).not.toBeAny()
          expectTypeOf(context.item).not.toBeAny()
          return context.item
        },
        paste(context) {
          expectTypeOf(context).not.toBeAny()
          expectTypeOf(context.item).not.toBeAny()
          return context.item
        }
      },
      fields: {
        title: { type: 'text' }
      }
    })
  })

  it('accepts the name that marks the copies of items', () => {
    assertType<FormSchema<Entry>>({
      type: 'form',
      clipboard: { name: 'style' },
      fields: {}
    })
    assertType<FormSchema<Entry>>({
      type: 'form',
      // @ts-expect-error - name is a string
      clipboard: { name: true },
      fields: {}
    })
  })

  it('accepts interchange, also with copy/paste callbacks', () => {
    assertType<FormSchema<Entry>>({
      type: 'form',
      clipboard: { interchange: true },
      fields: {}
    })
    assertType<FormSchema<Entry>>({
      type: 'form',
      clipboard: { interchange: true, copy: ({ item }) => item },
      fields: {}
    })
    assertType<FormSchema<Entry>>({
      type: 'form',
      // @ts-expect-error - interchange is a boolean
      clipboard: { interchange: 'zip' },
      fields: {}
    })
  })
})

describe('CustomComponentProps and CustomComponentEmits', () => {
  it('describe the props and events of custom components', () => {
    type Props = CustomComponentProps<Entry, number>
    expectTypeOf<Props['context']>().toEqualTypeOf<SchemaContext<Entry>>()
    expectTypeOf<Props['context']['item']['title']>().toBeString()
    expectTypeOf<Props['modelValue']>().toBeNumber()
    // Custom types of `defineType()` receive their own schema too:
    expectTypeOf<Props['schema']['type']>().toBeString()
    expectTypeOf<Props['schema']['label']>().not.toBeAny()
    expectTypeOf<Props['schema']['max']>().toBeUnknown()
    type RatingSchema = FieldSchemaBase<Entry> & { max?: number }
    expectTypeOf<CustomComponentProps<Entry, number, RatingSchema>['schema']>()
      .toEqualTypeOf<RatingSchema>()
    const emit = defineEmits<CustomComponentEmits<number>>()
    emit('update:modelValue', 1)
    emit('change')
    emit('focus')
    emit('blur')
    // @ts-expect-error Not a number.
    emit('update:modelValue', '1')
    // @ts-expect-error Unknown event.
    emit('select')
    // `update:modelValue` emits the schema's `input` event:
    expectTypeOf<CustomComponentEmits>().not.toHaveProperty('input')
  })

  it('reads schema values with `context.getSchemaValue()`', () => {
    const context = {} as SchemaContext<Entry>
    expectTypeOf(context.getSchemaValue('label')).toBeAny()
    expectTypeOf(
      context.getSchemaValue('max', { type: Number, default: 5 })
    ).toBeNumber()
    expectTypeOf(context.getSchemaValue<string>('label')).toBeString()
    context.getSchemaValue(['options', 'label'])
    context.getSchemaValue('label', {
      type: [String, Object],
      default: context => {
        expectTypeOf(context.item.title).toBeString()
        return 'Rating'
      }
    })
  })
})
