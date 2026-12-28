import { expectTypeOf, assertType, describe, it } from 'vitest'
import type { Field, Fields, FormSchema } from '@ditojs/admin'
import type {
  Address,
  Entry,
  Parent,
  ParentWithAddress,
  ParentWithMarkers
} from './fixtures.ts'

describe('Fields', () => {
  it('accepts data-only fields', () => {
    assertType<Fields<Parent>>({
      title: { type: 'text' }
    })
  })

  it('infers array element type for list fields', () => {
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

  it('accepts UI-only keys for non-data fields', () => {
    assertType<Fields<ParentWithMarkers>>({
      viewButton: {
        type: 'button',
        text: 'View',
        onClick({ item }) {
          expectTypeOf(item).not.toBeAny()
          expectTypeOf(item).toHaveProperty('title')
          expectTypeOf(item).toHaveProperty('entries')
          expectTypeOf(item).not.toHaveProperty('viewButton')
          expectTypeOf(item).not.toHaveProperty('spacer')
        }
      }
    })
  })

  it('provides typed item in callbacks for data keys', () => {
    assertType<Fields<Parent>>({
      title: {
        type: 'text',
        formatValue({ item }) {
          expectTypeOf(item).not.toBeAny()
          expectTypeOf(item.title).toBeString()
          expectTypeOf(item.entries).toEqualTypeOf<Entry[]>()
        }
      }
    })
  })
})

describe('Fields with object-valued keys', () => {
  it('provides parent item type in field callbacks, not the value type', () => {
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'component',
        component: {} as any,
        label({ item }) {
          expectTypeOf(item).not.toBeAny()
          expectTypeOf(item).toHaveProperty('title')
          expectTypeOf(item).toHaveProperty('address')
          // item should be ParentWithAddress, not Address
          expectTypeOf(item.title).toBeString()
          return 'Address'
        }
      }
    })
  })

  it('provides typed option from value type in multiselect', () => {
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'multiselect',
        options: {
          label({ option }) {
            expectTypeOf(option).not.toBeAny()
            expectTypeOf(option).toHaveProperty('street')
            expectTypeOf(option).toHaveProperty('city')
            return option.street
          }
        }
      }
    })
  })

  it('provides the parent item in array fields that are not sources', () => {
    type Article = { title: string; tags: string[]; entries: Entry[] }

    assertType<Fields<Article>>({
      entries: {
        type: 'multiselect',
        options: {
          data({ item }) {
            expectTypeOf(item).toEqualTypeOf<Article>()
            return item.entries
          }
        }
      },
      tags: {
        type: 'checkboxes',
        if({ item }) {
          expectTypeOf(item).toEqualTypeOf<Article>()
          return !!item.title
        }
      }
    })
  })

  it('provides the parent item to lists and the element to their items', () => {
    assertType<Fields<Parent>>({
      entries: {
        type: 'list',
        if({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return !!item.title
        },
        creatable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return !!item.title
        },
        editable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return !!item.title
        },
        paginate({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return item.entries.length
        },
        onChange({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
        },
        buttons: {
          archive: {
            onClick({ item }) {
              expectTypeOf(item).toEqualTypeOf<Parent>()
            }
          }
        },
        itemLabel({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
          return item.title
        },
        render({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
          return item.title
        },
        columns: {
          title: {
            render({ item }) {
              expectTypeOf(item).toEqualTypeOf<Entry>()
              return item.title
            }
          }
        }
      }
    })
  })

  it('provides the parent item to the panels of lists', () => {
    assertType<Fields<Parent>>({
      entries: {
        type: 'list',
        panels: {
          info: {
            type: 'panel',
            fields: {
              title: {
                type: 'text',
                if({ item }) {
                  expectTypeOf(item).toEqualTypeOf<Parent>()
                  return item.entries.length > 0
                }
              }
            }
          }
        }
      }
    })
  })

  it('provides the element to the options of each tree item', () => {
    assertType<Fields<Parent>>({
      entries: {
        type: 'tree-list',
        visible({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return !!item.title
        },
        draggable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Parent>()
          return !!item.title
        },
        editable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
          return !!item.title
        },
        deletable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
          return !!item.title
        },
        collapsed({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
          return !!item.title
        }
      }
    })
  })

  it('provides the object to its buttons and label', () => {
    type Person = { name: string; address: Address }

    assertType<Fields<Person>>({
      address: {
        type: 'object',
        creatable({ item }) {
          expectTypeOf(item).toEqualTypeOf<Person>()
          return !!item.name
        },
        buttons: {
          locate: {
            onClick({ item }) {
              expectTypeOf(item).toEqualTypeOf<Address>()
            }
          }
        },
        itemLabel({ item }) {
          expectTypeOf(item).toEqualTypeOf<Address>()
          return item.city
        }
      }
    })
  })

  it('provides the array of files to the callbacks of uploaded files', () => {
    type File = { name: string }
    type Document = { title: string; files: File[]; cover: File }

    assertType<Fields<Document>>({
      files: {
        type: 'upload',
        multiple: true,
        if({ item }) {
          expectTypeOf(item).toEqualTypeOf<Document>()
          return !!item.title
        },
        render({ item }) {
          expectTypeOf(item).toEqualTypeOf<File[]>()
          return item.length
        },
        thumbnailUrl({ item }) {
          expectTypeOf(item).toEqualTypeOf<File[]>()
          return item[0].name
        },
        downloadUrl({ item }) {
          expectTypeOf(item).toEqualTypeOf<File[]>()
          return item[0].name
        }
      },
      cover: {
        type: 'upload',
        downloadUrl({ item }) {
          expectTypeOf(item).toEqualTypeOf<Document>()
          return item.cover.name
        }
      }
    })
  })

  it('provides nested item type in source field forms', () => {
    assertType<Fields<ParentWithAddress>>({
      address: {
        type: 'object',
        form: {
          type: 'form',
          fields: {
            street: { type: 'text' },
            city: { type: 'text' }
          }
        } satisfies FormSchema<Address>
      }
    })
  })
})

describe('Fields negative tests', () => {
  it('rejects unknown keys', () => {
    assertType<Fields<Parent>>({
      title: { type: 'text' },
      // @ts-expect-error 'nonExistent' is not a key of Parent
      nonExistent: { type: 'text' }
    })
  })
})

describe('Fields<any> compatibility', () => {
  it('Fields<Specific> is assignable to Fields<any>', () => {
    const specific: Fields<Parent> = {
      title: { type: 'text' }
    }
    assertType<Fields<any>>(specific)
  })

  it('Field<Specific> is assignable to Field<any>', () => {
    const specific: Field<Parent> = { type: 'text' }
    assertType<Field<any>>(specific)
    assertType<Field>(specific)
  })
})
