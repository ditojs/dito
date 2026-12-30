import { expectTypeOf, assertType, describe, it } from 'vitest'
import { html } from '@ditojs/utils'
import type {
  ApiConfig,
  ApiResource,
  Fields,
  FormSchema,
  ListSchema,
  MultiselectSchema,
  PanelSchema,
  Resource,
  SchemaContext,
  SectionSchema,
  ViewSchema
} from '@ditojs/admin'
import type { Entry, Parent } from './fixtures.ts'

describe('SchemaContext', () => {
  it('is read-only, except `isRunning`', () => {
    const context = {} as SchemaContext<Entry>
    // @ts-expect-error - contexts only hand out their values
    context.item = { id: 1, title: 'Emma' }
    context.isRunning = false
    expectTypeOf(context.searchTerm).toEqualTypeOf<string | undefined>()
    expectTypeOf(context.user!.username).toBeAny()
    context.download({ url: '/export', query: { format: 'csv' } })
    context.request({ url: '/books', signal: new AbortController().signal })
  })

  it('has the api completed with its defaults', () => {
    const { api } = {} as SchemaContext<Entry>
    expectTypeOf(api.getApiUrl({ url: 'books' })).toBeString()
    expectTypeOf(api.locale).toBeString()
  })

  it('has `null` for query parameters without a value', () => {
    const { routeQuery } = {} as SchemaContext<Entry>
    expectTypeOf(routeQuery.debug).toEqualTypeOf<
      string | null | (string | null)[]
    >()
  })

  it('accepts headers and left out query parameters in request()', () => {
    const context = {} as SchemaContext<Entry>
    const search = undefined as string | undefined
    context.request({
      url: '/books',
      query: { published: true, author: null, tags: ['a', 'b'], search },
      headers: { Accept: 'text/csv' }
    })
    context.request({ url: '/books', query: [['published', true]] })
    context.request({ url: '/books', query: null })
    context.download({ url: '/books', query: context.sourceQuery })
    // @ts-expect-error - objects aren't query parameters
    context.request({ url: '/books', query: { filter: { id: 1 } } })
  })

  it('skips missing paragraphs in notify()', () => {
    const context = {} as SchemaContext<Entry>
    context.notify({ text: ['Saved', undefined as string | undefined] })
  })
})

describe('field options', () => {
  it('accepts labels with affixes', () => {
    assertType<Fields<Entry>>({
      title: { type: 'text', label: { text: 'Title', suffix: 'required' } }
    })
  })

  it('accepts labels, info and render() results as text or `html`', () => {
    assertType<Fields<Entry>>({
      title: {
        type: 'text',
        label: html`<b>Title</b>`,
        info: html`The <i>cover</i> title`
      },
      id: { type: 'number', label: { text: html`<b>ID</b>`, prefix: '1.' } }
    })
    assertType<ListSchema<Entry>>({
      type: 'list',
      itemLabel: ({ item }) => html`<b>${item.title}</b>`,
      render: ({ item }) => html`<b>${item.title}</b>`,
      columns: {
        title: { render: ({ value }) => html`<b>${value}</b>` }
      }
    })
  })

  it('types the context of affixes and accepts their styles', () => {
    assertType<Fields<Entry>>({
      title: {
        type: 'text',
        prefix: { text: '#', style: { opacity: '0.5' } },
        suffix: {
          type: 'button',
          text: 'Copy',
          if: ({ item }) => {
            expectTypeOf(item).toEqualTypeOf<Entry>()
            return true
          },
          onClick: ({ item }) => {
            expectTypeOf(item).toEqualTypeOf<Entry>()
          }
        }
      }
    })
  })

  it('accepts handlers of native events', () => {
    assertType<Fields<Entry>>({
      title: {
        type: 'text',
        onKeydown({ item }) {
          expectTypeOf(item).toEqualTypeOf<Entry>()
        }
      }
    })
    assertType<Fields<Entry>>({
      // @ts-expect-error - there is no such event
      title: { type: 'text', onKeydwon() {} }
    })
  })

  it('accepts callbacks without a thumbnail', () => {
    assertType<Fields<Entry>>({
      title: { type: 'upload', thumbnailUrl: () => null }
    })
  })

  it('accepts loaded tabs and panels', () => {
    const tab = { type: 'tab' as const, label: 'Main', fields: {} }
    const panel = { type: 'panel' as const, fields: {} }
    assertType<FormSchema<Entry>>({
      type: 'form',
      tabs: { main: Promise.resolve({ default: tab }) },
      panels: { info: () => Promise.resolve({ panel }) }
    })
    assertType<ViewSchema<Entry>>({
      type: 'view',
      tabs: { main: () => Promise.resolve({ tab }) }
    })
  })

  it('accepts widths that grow with their content, and CSS functions', () => {
    assertType<Fields<Entry>>({
      id: { type: 'number', width: '>auto' },
      title: { type: 'text', width: 'calc(50% - 8px)' }
    })
    assertType<Fields<Entry>>({
      id: { type: 'number', width: '>min(50%, 200px)' },
      // @ts-expect-error Unknown keyword.
      title: { type: 'text', width: 'wide' }
    })
  })

  it('accepts markup without headings and trimmed code', () => {
    assertType<Fields<Entry>>({
      title: { type: 'markup', nodes: { heading: false } }
    })
    assertType<Fields<Entry>>({ title: { type: 'code', trim: true } })
  })

  it('accepts ranges without limits and buttons for paragraphs', () => {
    assertType<Fields<Entry>>({
      id: { type: 'number', range: () => null },
      title: { type: 'markup', nodes: { paragraph: true } }
    })
  })

  it('needs a filter to search options', () => {
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      search: { filter: () => [], debounce: 300 }
    })
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      // @ts-expect-error - only `filter` finds options
      search: { debounce: 300 }
    })
  })

  it('accepts the width operators and CSS units', () => {
    assertType<Fields<Entry>>({
      title: { type: 'text', width: '>50%' },
      id: { type: 'number', width: '120px' }
    })
  })

  it('only accepts boolean placeholders in multiselects', () => {
    assertType<Fields<Entry>>({
      // @ts-expect-error - text fields only display strings
      title: { type: 'text', placeholder: false }
    })
    assertType<MultiselectSchema<Entry>>({
      type: 'multiselect',
      placeholder: false
    })
  })

  it('only accepts searches in multiselects', () => {
    assertType<Fields<Entry>>({
      // @ts-expect-error - only multiselects search their options
      title: { type: 'select', search: () => [] }
    })
  })

  it('accepts the display formats of dates in `formats`', () => {
    assertType<Fields<Entry>>({
      title: { type: 'date', formats: { date: { month: 'short' } } }
    })
    assertType<Fields<Entry>>({
      // @ts-expect-error - dates take their display formats in `formats`
      title: { type: 'date', format: { date: { month: 'short' } } }
    })
  })

  it('takes plain values for options that are read raw', () => {
    assertType<Fields<Entry>>({
      // @ts-expect-error - `trim` isn't a callback
      title: { type: 'text', trim: () => true }
    })
    assertType<Fields<Parent>>({
      // @ts-expect-error - `inlined` isn't a callback
      entries: { type: 'list', inlined: () => true }
    })
    assertType<PanelSchema<Entry>>({
      type: 'panel',
      // @ts-expect-error - panels read `disabled` raw
      disabled: () => true
    })
  })

  it('accepts the standard values of `autocomplete`', () => {
    assertType<Fields<Entry>>({
      title: { type: 'text', autocomplete: 'username' },
      id: { type: 'text', autocomplete: 'shipping street-address' }
    })
    assertType<Fields<Entry>>({
      // @ts-expect-error - only standard values fill in fields
      title: { type: 'text', autocomplete: 'usrname' }
    })
  })

  it('types the data of data schemas as values or loaders', () => {
    assertType<Fields<Entry>>({
      title: {
        type: 'value',
        data:
          ({ item }) =>
          () =>
            item.title
      }
    })
  })
})

describe('lists and forms', () => {
  it('accepts the options of the inlined form of `fields`', () => {
    assertType<ListSchema<Parent>>({
      type: 'list',
      fields: { title: { type: 'text' } },
      compact: true,
      clipboard: true,
      tabs: { main: { type: 'tab', fields: {} } }
    })
  })

  it('takes booleans for `editable` and `deletable` of lists', () => {
    assertType<ListSchema<Parent>>({
      type: 'list',
      // @ts-expect-error - their buttons have no labels of their own
      editable: { label: 'Open' }
    })
  })

  it('accepts the item options of forms', () => {
    assertType<FormSchema<Entry>>({
      type: 'form',
      creatable: false,
      editable: ({ item }) => item.id > 0,
      deletable: false,
      draggable: false
    })
    assertType<FormSchema<Entry>>({
      type: 'form',
      // @ts-expect-error - `idKey` belongs to the list or object
      idKey: 'uid'
    })
  })

  it('accepts `nested` on panels', () => {
    assertType<PanelSchema<Entry>>({ type: 'panel', nested: true })
  })

  it('accepts resources as functions', () => {
    assertType<Resource>(({ method }) => ({ path: 'items', method }))
  })

  it('accepts resources without `type`', () => {
    assertType<ApiResource>({ path: 'self', method: 'get' })
  })

  it('accepts the widths of filters', () => {
    assertType<ListSchema<Parent>>({
      type: 'list',
      filters: { title: { filter: 'text', width: '1/2' } }
    })
  })
})

describe('events', () => {
  it('only types lifecycle events where they fire', () => {
    assertType<Fields<Entry>>({
      // @ts-expect-error - fields don't initialize
      title: { type: 'text', onInitialize() {} }
    })
    assertType<SectionSchema<Entry>>({
      type: 'section',
      onInitialize() {},
      onDestroy() {}
    })
    // Lists fire `load` on the schema around them:
    // @ts-expect-error - lists don't load themselves
    assertType<ListSchema<Parent>>({ type: 'list', onLoad() {} })
    assertType<FormSchema<Entry>>({ type: 'form', onLoad() {} })
    assertType<SectionSchema<Entry>>({ type: 'section', onLoad() {} })
    assertType<PanelSchema<Entry>>({ type: 'panel', onLoad() {} })
    assertType<ViewSchema<Entry>>({ type: 'view', onInitialize() {} })
  })

  it('types the clicks that bubble from buttons', () => {
    assertType<FormSchema<Entry>>({ type: 'form', onClick() {} })
    assertType<ViewSchema<Entry>>({ type: 'view', onClick() {} })
    assertType<SectionSchema<Entry>>({ type: 'section', onClick() {} })
  })

  it('accepts view labels as callbacks', () => {
    assertType<ViewSchema<Entry>>({ type: 'view', label: () => 'Entries' })
  })

  it('passes forms and views to the callbacks of `api.defaults`', () => {
    assertType<ApiConfig['defaults']>({
      form: schema => ({ compact: schema.type === 'form' }),
      view: schema => ({ wide: schema.type === 'view' })
    })
  })
})
