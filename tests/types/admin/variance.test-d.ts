import { assertType, describe, expectTypeOf, it } from 'vitest'
import type {
  View,
  FormSchema,
  Field,
  Fields,
  PanelSchema,
  SectionSchema,
  ButtonSchema,
  ResolvableForm,
  SchemaContext,
  ViewSchema
} from '@ditojs/admin'
import type { Entry, Parent } from './fixtures.ts'

type DeepItem = {
  title: string
  items: { type: string }[]
  tags: string[]
}

describe('Variance: typed schemas assignable to any', () => {
  it('Field<Entry> is assignable to Field<any>', () => {
    const field: Field<Entry> = {
      type: 'text'
    }
    assertType<Field<any>>(field)
  })

  it('ButtonSchema<Entry> is assignable to Field<any>', () => {
    const button: ButtonSchema<Entry> = {
      type: 'button',
      text: 'Click me'
    }
    assertType<Field<any>>(button)
  })

  it('PanelSchema<Entry> is assignable to PanelSchema<any>', () => {
    const panel: PanelSchema<Entry> = {
      type: 'panel',
      fields: {
        title: { type: 'text' }
      }
    }
    assertType<PanelSchema<any>>(panel)
  })

  it('View<Entry> is assignable to View<any>', () => {
    const view: View<Entry> = {
      type: 'view',
      fields: {
        title: { type: 'text' }
      }
    }
    assertType<View<any>>(view)
  })

  it('View<Entry> with panels is assignable to View<any>', () => {
    const view: View<Entry> = {
      type: 'view',
      fields: {
        title: { type: 'text' }
      },
      panels: {
        sidebar: {
          type: 'panel',
          fields: {
            title: { type: 'text' }
          }
        }
      }
    }
    assertType<View<any>>(view)
  })

  it('Record of typed views assignable to Record<string, View<any>>', () => {
    const views = {
      entries: {
        type: 'view',
        fields: {
          title: { type: 'text' }
        }
      } satisfies View<Entry>
    }
    assertType<Record<string, View<any>>>(views)
  })

  it('FormSchema<Entry> is assignable to ResolvableForm<any>', () => {
    const form: FormSchema<Entry> = {
      type: 'form',
      fields: {
        title: { type: 'text' }
      }
    }
    assertType<ResolvableForm<any>>(form)
  })

  it('FormSchema<Parent> (array props) is assignable to ResolvableForm<any>', () => {
    const form: FormSchema<Parent> = {
      type: 'form',
      fields: {
        title: { type: 'text' }
      }
    }
    assertType<ResolvableForm<any>>(form)
  })

  it('FormSchema with primitive + nested arrays is assignable to ResolvableForm<any>', () => {
    const form: FormSchema<DeepItem> = {
      type: 'form',
      fields: {
        title: { type: 'text' }
      }
    }
    assertType<ResolvableForm<any>>(form)
  })

  it('Record of typed forms assignable to Record<string, ResolvableForm>', () => {
    const forms = {
      entry: {
        type: 'form',
        fields: {
          title: { type: 'text' }
        }
      } satisfies FormSchema<Entry>
    }
    assertType<Record<string, ResolvableForm>>(forms)
  })
})

describe('Variance: schemas of untyped records and of any', () => {
  type Item = Record<string, unknown>

  it('are assignable to each other', () => {
    expectTypeOf<Field<Item>>().toExtend<Field>()
    expectTypeOf<Field>().toExtend<Field<Item>>()
    expectTypeOf<Fields<Item>>().toExtend<Fields>()
    expectTypeOf<Fields>().toExtend<Fields<Item>>()
    expectTypeOf<PanelSchema<Item>>().toExtend<PanelSchema>()
    expectTypeOf<PanelSchema>().toExtend<PanelSchema<Item>>()
    expectTypeOf<SectionSchema<Item>>().toExtend<SectionSchema>()
    expectTypeOf<SectionSchema>().toExtend<SectionSchema<Item>>()
  })
})

describe('Annotated callbacks', () => {
  type Item = { id: number; name: string }
  type ItemWithButton = Item & { save: never }

  it('are accepted in schemas without an item type', () => {
    const view = {
      type: 'view',
      field: {
        type: 'list',
        columns: {
          name: { render: ({ item }: SchemaContext<Item>) => item.name }
        }
      }
    } satisfies ViewSchema<Item>
    assertType<View>(view)
    const hasName = ({ item }: { item: { name: string } }) => !!item.name
    assertType<FormSchema>({
      type: 'form',
      fields: { name: { type: 'text', if: hasName } }
    })
  })

  it('are shared by items that only differ in their `never` keys', () => {
    const onClick = ({ item }: SchemaContext<Item>) => item.id
    const onChange = ({ item }: SchemaContext<ItemWithButton>) => item.id
    assertType<FormSchema<ItemWithButton>>({
      type: 'form',
      fields: { save: { type: 'button', onClick } }
    })
    assertType<FormSchema<Item>>({
      type: 'form',
      fields: { name: { type: 'text', onChange } }
    })
  })

  it('are refused for other items', () => {
    const onChange = ({ item }: SchemaContext<{ name: number }>) => item.name
    assertType<FormSchema<Item>>({
      type: 'form',
      fields: {
        // @ts-expect-error
        name: { type: 'text', onChange }
      }
    })
  })
})
