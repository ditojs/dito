import { expectTypeOf, assertType, describe, it } from 'vitest'
import type {
  FormSchema,
  SectionSchema,
  TabSchema,
  View,
  ViewSchema
} from '@ditojs/admin'
import { html } from '@ditojs/utils'
import type { Entry } from './fixtures.ts'

describe('View with list field', () => {
  it('accepts view with single list field and inline form', () => {
    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        itemLabel: 'title',
        form: {
          type: 'form',
          fields: {
            title: { type: 'text' }
          }
        }
      }
    }
  })

  it('accepts view with single list field and FormSchema variable', () => {
    const entryForm: FormSchema<Entry> = {
      type: 'form',
      fields: {
        title: { type: 'text' }
      }
    }

    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        itemLabel: 'title',
        form: entryForm
      }
    }
  })

  it('accepts view with single list field and promised form', () => {
    const promisedForm: Promise<Record<string, FormSchema<Entry>>> =
      Promise.resolve({
        entryForm: { type: 'form', fields: {} }
      })

    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        itemLabel: 'title',
        form: promisedForm
      }
    }
  })

  it('accepts view with fields', () => {
    const view: View<Entry> = {
      type: 'view',
      fields: {
        title: {
          type: 'text',
          formatValue({ item }) {
            expectTypeOf(item).not.toBeAny()
            expectTypeOf(item.title).toBeString()
          }
        }
      }
    }
  })
})

describe('View tabs and events', () => {
  it('accepts tabs on a view', () => {
    const view: View<Entry> = {
      type: 'view',
      tabs: {
        overview: {
          type: 'tab',
          label: 'Overview'
        },
        details: {
          type: 'tab',
          label: 'Details',
          defaultTab: true
        }
      }
    }
  })

  it('accepts events on a view', () => {
    const view: View<Entry> = {
      type: 'view',
      onChange({ item }) {
        expectTypeOf(item).not.toBeAny()
        expectTypeOf(item.id).toBeNumber()
      },
      // `input` bubbles to views and forms like `change`:
      onInput({ item }) {
        expectTypeOf(item.id).toBeNumber()
      }
    }
  })

  it('rejects `resource`, which views never load', () => {
    const view: View<Entry> = {
      type: 'view',
      // @ts-expect-error Views have no resource.
      resource: 'entries'
    }
  })

  it('accepts onToggle() on inlined forms, not on views and lists', () => {
    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        inlined: true,
        form: {
          type: 'form',
          onToggle({ item, collapsed }) {
            expectTypeOf(item).not.toBeAny()
            expectTypeOf(item.title).toBeString()
            expectTypeOf(collapsed).toBeBoolean()
          }
        }
      }
    }
    const invalidView: View<Entry> = {
      type: 'view',
      // @ts-expect-error: Views don't fire `toggle`.
      onToggle() {}
    }
    const invalidList: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        // @ts-expect-error: Lists don't fire `toggle`.
        onToggle() {}
      }
    }
  })
})

describe('List filters', () => {
  it('accepts filter with custom fields using arbitrary keys', () => {
    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        filters: {
          title: {
            filter: 'text',
            operators: ['contains', 'equals']
          },
          author: {
            filter: 'text',
            operators: true
          },
          createdAt: {
            filter: 'date-range'
          },
          status: {
            fields: {
              pattern: {
                type: 'select',
                options: ['active', 'inactive']
              }
            }
          }
        }
      }
    }
  })

  it('accepts the labels of fields as labels of filters', () => {
    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        filters: {
          title: { filter: 'text', label: html`<em>Title</em>` },
          createdAt: { filter: 'date-range', label: { text: 'Created' } },
          status: {
            label: () => 'Status',
            fields: { status: { type: 'text' } }
          }
        }
      }
    }
  })

  it('accepts boolean and sticky filters', () => {
    const view: View<Entry> = {
      type: 'view',
      field: {
        type: 'list',
        filters: {
          sticky: true,
          title: true
        }
      }
    }
  })
})

describe('TabSchema', () => {
  type Book = { title: string }

  const tab: TabSchema<Book> = {
    type: 'tab',
    label: 'Details',
    defaultTab: ({ item }) => {
      expectTypeOf(item).toEqualTypeOf<Book>()
      return true
    },
    fields: {
      title: { type: 'text' }
    }
  }

  it('types tabs of forms, views and sections kept on their own', () => {
    assertType<FormSchema<Book>>({ type: 'form', tabs: { tab } })
    assertType<ViewSchema<Book>>({ type: 'view', tabs: { tab } })
    assertType<SectionSchema<Book>>({ type: 'section', tabs: { tab } })
    assertType<FormSchema<Book>>({
      type: 'form',
      tabs: { tab: () => Promise.resolve({ tab }) }
    })
  })

  it('refuses wrong options', () => {
    // @ts-expect-error Tabs have no tabs.
    assertType<TabSchema<Book>>({ type: 'tab', tabs: {} })
    // @ts-expect-error Not a tab.
    assertType<TabSchema<Book>>({ type: 'form' })
    assertType<ViewSchema<Book>>({
      type: 'view',
      // @ts-expect-error Unknown option.
      tabs: { tab: { type: 'tab', nope: true } }
    })
  })

  it('types the callbacks of tabs written directly in views', () => {
    assertType<ViewSchema<Book>>({
      type: 'view',
      tabs: {
        tab: {
          type: 'tab',
          if: ({ item }) => {
            expectTypeOf(item).toEqualTypeOf<Book>()
            return true
          },
          buttons: {
            check: {
              onClick: ({ item }) => {
                expectTypeOf(item).toEqualTypeOf<Book>()
              }
            }
          }
        }
      }
    })
  })
})
