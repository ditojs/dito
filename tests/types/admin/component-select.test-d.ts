import { expectTypeOf, assertType, describe, it } from 'vitest'
import type { Fields, SelectSchema, MultiselectSchema } from '@ditojs/admin'
import type { Address, Entry, ParentWithAddress } from './fixtures.ts'

describe('SelectSchema', () => {
  it('accepts callbacks without options', () => {
    const isLoaded = false as boolean
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: () => (isLoaded ? ['draft'] : undefined)
    })
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: { data: () => async () => (isLoaded ? ['draft'] : null) }
    })
  })

  it('accepts simple string array options', () => {
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: ['draft', 'published', 'archived']
    })
  })

  it('accepts label/value object options', () => {
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Published', value: 'published' }
      ]
    })
  })

  it('accepts options with data callback', () => {
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: {
        data({ item }) {
          expectTypeOf(item).not.toBeAny()
          expectTypeOf(item).toMatchTypeOf<Entry>()
          return [
            { label: 'Option A', value: 1 },
            { label: 'Option B', value: 2 }
          ]
        },
        label: 'label',
        value: 'value'
      }
    })
  })

  it('accepts the group of options as a key or a callback', () => {
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: { data: [], group: 'kind' }
    })
    assertType<SelectSchema<Entry>>({
      type: 'select',
      options: {
        data: [],
        group({ option }) {
          expectTypeOf(option).toBeAny()
          return option.kind
        }
      }
    })
    assertType<SelectSchema<Entry>>({
      type: 'select',
      // @ts-expect-error `options.group` groups the options
      groupBy: 'kind'
    })
  })

  it('accepts relate by id or by a key', () => {
    assertType<SelectSchema<Entry>>({ type: 'select', relate: true })
    assertType<SelectSchema<Entry>>({ type: 'select', relate: 'code' })
    assertType<SelectSchema<Entry>>({
      type: 'select',
      // @ts-expect-error `relate` takes the key
      relateBy: 'id'
    })
  })
})

describe('MultiselectSchema', () => {
  it('accepts multiple, searchable, taggable', () => {
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      multiple: true,
      searchable: true,
      taggable: true,
      stayOpen: true
    })
  })

  it('accepts callbacks for multiple, searchable, taggable', () => {
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      multiple: ({ item }) => !!item.title,
      searchable: () => true,
      taggable: () => false,
      stayOpen: () => true
    })
  })

  it('accepts label and value converters for taggable', () => {
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      taggable: {
        label({ item, value }) {
          expectTypeOf(item).toMatchTypeOf<Entry>()
          expectTypeOf(value).toBeString()
          return value.toUpperCase()
        },
        value: ({ value }) => value.toLowerCase()
      }
    })
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      taggable: ({ item }) => (item.title ? { value: () => 'new' } : false)
    })
  })

  it('accepts typed $Option with search callback', () => {
    type Tag = { id: number; name: string }

    assertType<MultiselectSchema<Entry, Tag>>({
      type: 'multiselect',
      searchable: true,
      search({ item, searchTerm }) {
        expectTypeOf(item).not.toBeAny()
        expectTypeOf(item).toMatchTypeOf<Entry>()
        expectTypeOf(searchTerm).not.toBeAny()
        expectTypeOf(searchTerm).toBeString()
        return [] as Tag[]
      },
      options: {
        data: [] as Tag[],
        label: 'name',
        value: 'id'
      }
    })
  })

  it('accepts search in fields that hold a related item', () => {
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'multiselect',
        search({ item, searchTerm }) {
          expectTypeOf(item.address).toEqualTypeOf<Address>()
          expectTypeOf(searchTerm).toBeString()
          return [item.address]
        }
      }
    })
    assertType<Fields<{ address: Address | null }>>({
      address: {
        type: 'multiselect',
        search: {
          filter({ searchTerm }) {
            expectTypeOf(searchTerm).toBeString()
            return [{ street: searchTerm, city: '' }]
          },
          debounce: 100
        }
      }
    })
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'multiselect',
        // @ts-expect-error It finds addresses.
        search: () => [{ title: '' }]
      }
    })
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'select',
        // @ts-expect-error Only multiselects search.
        search: () => []
      }
    })
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'select',
        // @ts-expect-error Only multiselects hold several values.
        multiple: true
      }
    })
  })

  it('accepts shared schemas and labelled results of related items', () => {
    const address: MultiselectSchema<ParentWithAddress, Address> = {
      type: 'multiselect',
      placeholder: true,
      search: ({ item }) => [{ label: item.title, value: item.address }]
    }
    assertType<Fields<ParentWithAddress>>({ address })
  })

  it('accepts label/value as accessor callbacks with typed option', () => {
    type Tag = { id: number; name: string }

    assertType<MultiselectSchema<Entry, Tag>>({
      type: 'multiselect',
      options: {
        data: [] as Tag[],
        label({ option }) {
          expectTypeOf(option).not.toBeAny()
          return option.name
        },
        value({ option }) {
          expectTypeOf(option).not.toBeAny()
          return option.id
        }
      }
    })
  })

  it('rejects invalid type', () => {
    assertType<MultiselectSchema<Entry>>({
      // @ts-expect-error 'radio' is not assignable to 'multiselect'
      type: 'radio'
    })
  })
})
