import { vi } from 'vitest'
import { reactive, nextTick } from 'vue'
import SchemaContext from './SchemaContext.ts'
import { defineType } from './utils/schema/types.ts'
import { mountSchema } from './test/mount.ts'
import type { Data, Schema } from './utils/types.ts'
import type { Services } from './utils/services.ts'

// Define minimal types, as the actual type components can't be
// imported without a Vue SFC compiler:
const component = {}
defineType({ type: 'text', component })
defineType({ type: 'section', component, defaultNested: false })

describe('SchemaContext', () => {
  describe('value', () => {
    it('reads the value of nested components from the root data', () => {
      const rootData = { items: [{ title: 'Book' }] }
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'items/0/title',
        nested: true
      })
      expect(context.value).toBe('Book')
    })

    it('reads the values of components, also while they are `undefined`', () => {
      // E.g. a computed value that the data model hasn't written yet, which is
      // not read through the data path.
      const component: any = { value: undefined }
      const rootData = { items: [{ status: 'Stale' }] }
      const context = new SchemaContext(component, {
        rootData,
        dataPath: 'items/0/status'
      })
      expect(context.value).toBe(undefined)
      component.value = 'Published'
      expect(context.value).toBe('Published')
    })

    it('is `undefined` for values missing in the root data', () => {
      // E.g. computed values that the data model hasn't written yet.
      const rootData = { items: [{}] }
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'items/0/status'
      })
      expect(context.value).toBe(undefined)
    })
  })

  // A library with authors and their books, as the root data of a form:
  const createLibrary = () => ({
    name: 'City Library',
    authors: [
      {
        name: 'Ann',
        books: [
          { title: 'First', tags: ['new'] },
          { title: 'Second', tags: [] }
        ]
      }
    ]
  })

  describe('items', () => {
    it('derives the item and parent item from the data path', () => {
      const rootData = createLibrary()
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'authors/0/books/1/title',
        nested: true
      })
      const [author] = rootData.authors
      expect(context.rootItem).toBe(rootData)
      expect(context.item).toBe(author.books[1])
      // The parent item skips the arrays that hold the items:
      expect(context.parentItem).toBe(author)
      expect(context.value).toBe('Second')
    })

    it('uses the item itself for data paths of items, if not nested', () => {
      const rootData = createLibrary()
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'authors/0/books/1',
        nested: false
      })
      expect(context.item).toBe(rootData.authors[0].books[1])
      expect(context.parentItem).toBe(rootData.authors[0])
      expect(context.value).toBe(undefined)
    })

    it('has no parent item at the root', () => {
      const rootData = createLibrary()
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'name',
        nested: true
      })
      expect(context.item).toBe(rootData)
      expect(context.parentItem).toBe(null)
      expect(context.parentItemDataPath).toBe(null)
      expect(context.parentItemIndex).toBe(null)
    })

    it('prefers the provided data over the data path for the item', () => {
      // E.g. items that are being created, which aren't in the root data yet:
      const rootData = createLibrary()
      const data = { title: 'Draft' }
      const context = new SchemaContext(null, {
        rootData,
        data,
        dataPath: 'authors/0/books/2/title',
        nested: true
      })
      expect(context.item).toBe(data)
      expect(context.parentItem).toBe(rootData.authors[0])
    })

    it('derives the parent item from the provided data path of the item', () => {
      // E.g. list buttons, whose data is the item that holds the list:
      const rootData = createLibrary()
      const [author] = rootData.authors
      const context = new SchemaContext(null, {
        rootData,
        data: author,
        dataPath: 'authors/0/books/export',
        itemDataPath: 'authors/0',
        nested: true
      })
      expect(context.item).toBe(author)
      expect(context.itemIndex).toBe(0)
      expect(context.parentItem).toBe(rootData)
      expect(context.parentItemDataPath).toBe('')
    })

    it('reads the item at the provided data path of the item', () => {
      const rootData = createLibrary()
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'authors/0/books/export',
        itemDataPath: 'authors/0',
        nested: true
      })
      expect(context.item).toBe(rootData.authors[0])
    })

    // E.g. for removed items or ones that are being created:
    it('are `null` for data paths missing in the root data', () => {
      const context = new SchemaContext(null, {
        rootData: { authors: [] },
        dataPath: 'authors/3/books/0/title'
      })
      expect(context.item).toBe(null)
      expect(context.parentItem).toBe(null)
    })

    it('are `null` without root data', () => {
      const context = new SchemaContext(null, { dataPath: '' })
      expect(context.rootItem).toBe(null)
      expect(context.item).toBe(null)
      expect(context.parentItem).toBe(null)
    })

    it('provides the serialized and clipboard items when given', () => {
      const serializedData = { title: 'Serialized' }
      const clipboardData = { title: 'Copied' }
      const context = new SchemaContext(null, { serializedData, clipboardData })
      expect(context.serializedItem).toBe(serializedData)
      expect(context.clipboardItem).toBe(clipboardData)
      const empty = new SchemaContext(null, {})
      expect(empty.serializedItem).toBe(null)
      expect(empty.serializedRootItem).toBe(null)
      expect(empty.clipboardItem).toBe(null)
    })
  })

  describe('data paths', () => {
    it('derives names, indices and the data paths of items', () => {
      const context = new SchemaContext(null, {
        rootData: createLibrary(),
        dataPath: 'authors/0/books/1/title',
        nested: true
      })
      expect(context.dataPath).toBe('authors/0/books/1/title')
      expect(context.name).toBe('title')
      expect(context.valueIndex).toBe(null)
      expect(context.itemDataPath).toBe('authors/0/books/1')
      expect(context.itemIndex).toBe(1)
      expect(context.parentItemDataPath).toBe('authors/0')
      expect(context.parentItemIndex).toBe(0)
    })

    it('derives the index of data paths of list items', () => {
      const context = new SchemaContext(null, {
        dataPath: 'authors/0/books/1',
        nested: false
      })
      expect(context.name).toBe(null)
      expect(context.valueIndex).toBe(1)
      expect(context.itemIndex).toBe(1)
      expect(context.parentItemIndex).toBe(0)
    })

    it('prefers the provided name', () => {
      const context = new SchemaContext(null, {
        dataPath: 'authors/0',
        name: 'author'
      })
      expect(context.name).toBe('author')
      expect(context.valueIndex).toBe(0)
    })

    it('defaults to an empty data path and no schema', () => {
      const context = new SchemaContext(null, {})
      expect(context.dataPath).toBe('')
      expect(context.schema).toBe(null)
    })
  })

  describe('component', () => {
    // A stand-in for the component that the context is created for:
    const createComponent = (): any => ({
      schema: { type: 'text' },
      itemLabel: 'Book',
      formLabel: 'Books'
    })

    it('falls back to the values of the component', () => {
      const component = createComponent()
      const context = new SchemaContext(component, { dataPath: 'title' })
      expect(context.schema).toBe(component.schema)
      expect(context.itemLabel).toBe('Book')
      expect(context.formLabel).toBe('Books')
    })

    it('overrides the values of the component with its own', () => {
      const component = createComponent()
      const schema = { type: 'section' }
      const context = new SchemaContext(component, { schema, user: null })
      expect(context.schema).toBe(schema)
      // Values explicitly set to `undefined` or `null` are kept too:
      expect(context.user).toBe(null)
      const undefinedContext = new SchemaContext(component, { api: undefined })
      expect(undefinedContext.api).toBe(undefined)
    })

    it('returns `null` for values that neither provides', () => {
      const context = new SchemaContext({} as Services, {})
      expect(context.user).toBe(null)
      expect(context.api).toBe(null)
      expect(context.itemLabel).toBe(null)
      expect(context.option).toBe(undefined)
      expect(context.options).toBe(undefined)
      expect(context.isSelected).toBe(false)
      expect(context.collapsed).toBe(undefined)
      expect(context.searchTerm).toBe(undefined)
      expect(context.error).toBe(undefined)
      expect(context.wasNotified).toBe(false)
      expect(context.isRunning).toBe(false)
      // Contexts outside of forms, views and lists, e.g. of dialogs:
      expect(context.isDirty).toBe(false)
      expect(context.isCreating).toBe(false)
      expect(context.selectedTab).toBe(null)
      expect(context.sourceQuery).toBe(null)
    })

    it('provides values of options and searches when given', () => {
      const option = { value: 'novel' }
      const context = new SchemaContext(
        {} as Services,
        {
          option,
          options: [option],
          isSelected: true,
          searchTerm: 'nov',
          collapsed: true
        }
      )
      expect(context.option).toBe(option)
      expect(context.options).toEqual([option])
      expect(context.isSelected).toBe(true)
      expect(context.searchTerm).toBe('nov')
      expect(context.collapsed).toBe(true)
    })

    it('provides the helper methods through its services', async () => {
      // E.g. the contexts that data models create for `computeValue()`, which
      // have no component:
      let context: SchemaContext | null = null
      await mountSchema({
        schema: {
          fields: {
            title: {
              type: 'text',
              computeValue: (computeContext: SchemaContext) => {
                context = computeContext
              }
            }
          }
        },
        api: { locale: 'en-US' },
        request: () => ({ data: { title: 'Orlando' } })
      })
      const { request, format, getResourceUrl } = context!
      expect(await request({ url: 'books/1' })).toEqual({ title: 'Orlando' })
      expect(format(1234.5, { date: false, time: false })).toBe('1,234.5')
      expect(getResourceUrl({ path: 'books' })).toBe('/books')
    })

    it('stores whether its action is running', () => {
      const context = new SchemaContext({} as Services, {})
      context.isRunning = true
      expect(context.isRunning).toBe(true)
    })

    // Like Vue's component proxies, which write all values to the component,
    // also when they're assigned to objects that inherit from them.
    const createComponentProxy = (component: Data): any =>
      new Proxy(component, {
        set(target, key, value) {
          target[key as string] = value
          return true
        }
      })

    it('sets whether the action of the component is running on it', () => {
      // E.g. to end the running state of a button before its click handler
      // returns.
      const component = { isRunning: true }
      const context = new SchemaContext(createComponentProxy(component), {})
      expect(context.isRunning).toBe(true)
      context.isRunning = false
      expect(component.isRunning).toBe(false)
      expect(context.isRunning).toBe(false)
    })
  })

  describe('creation', () => {
    it('creates the context object with functions', () => {
      const createContextObject = vi.fn(() => ({ dataPath: 'name' }))
      const context = new SchemaContext(null, createContextObject)
      expect(context.dataPath).toBe('name')
      expect(createContextObject).toHaveBeenCalledTimes(1)
    })

    it(`doesn't modify the passed context object`, () => {
      const object = { dataPath: 'name' }
      const context = new SchemaContext(null, object)
      expect(context.dataPath).toBe('name')
      expect(object).toEqual({ dataPath: 'name' })
    })

    it('works through reactive proxies', () => {
      const context = reactive(new SchemaContext(null, { dataPath: 'name' }))
      expect(context.dataPath).toBe('name')
    })
  })

  describe('extend()', () => {
    it('overrides values and keeps the others', () => {
      // E.g. to pass a serialized value on to a nested `serializeValue()`:
      const rootData = createLibrary()
      const context = new SchemaContext(null, {
        rootData,
        dataPath: 'authors/0/books/0/tags',
        nested: true
      })
      const extended = context.extend({ value: ['classic'] })
      expect(extended.value).toEqual(['classic'])
      expect(extended.item).toBe(rootData.authors[0].books[0])
      expect(extended.dataPath).toBe('authors/0/books/0/tags')
      expect(extended).toBeInstanceOf(SchemaContext)
    })

    it('shares the state of the extended context', () => {
      const context = new SchemaContext({} as Services, {})
      const extended = context.extend({})
      extended.isRunning = true
      expect(context.isRunning).toBe(true)
    })
  })

  describe('getSchemaValue()', () => {
    const schema = {
      label: 'Rating',
      max: '5',
      title: ({ item }: SchemaContext) => `Rate ${item.title}`
    }

    it('returns the values of its schema', () => {
      const context = new SchemaContext(null, { schema })
      expect(context.getSchemaValue('label')).toBe('Rating')
      expect(context.getSchemaValue('min')).toBe(undefined)
    })

    it('calls the callbacks of its schema with itself', () => {
      const context = new SchemaContext(null, {
        schema,
        rootData: { title: 'Emma', rating: 3 },
        dataPath: 'rating',
        nested: true
      })
      const { getSchemaValue } = context
      expect(getSchemaValue('title')).toBe('Rate Emma')
      const extended = context.extend({ item: { title: 'Persuasion' } })
      expect(extended.getSchemaValue('title')).toBe('Rate Persuasion')
    })

    it('converts the values to `type`', () => {
      const context = new SchemaContext(null, { schema })
      expect(context.getSchemaValue('max', { type: Number })).toBe(5)
    })

    it('returns `default` for missing values, calling it with itself', () => {
      const context = new SchemaContext(null, { schema })
      expect(context.getSchemaValue('min', { default: 1 })).toBe(1)
      expect(context.getSchemaValue('label', { default: 'Stars' })).toBe(
        'Rating'
      )
      const getDefault = vi.fn(() => 0)
      expect(context.getSchemaValue('min', { default: getDefault })).toBe(0)
      expect(getDefault).toHaveBeenCalledWith(context)
    })
  })

  describe('getValueAt()', () => {
    const createBookContext = () =>
      new SchemaContext(null, {
        rootData: createLibrary(),
        dataPath: 'authors/0/books/0/title',
        nested: true
      })

    it('reads values relative to the item, like `dataPath` of schemas', () => {
      const { getValueAt } = createBookContext()
      expect(getValueAt('title')).toBe('First')
      expect(getValueAt('../1/title')).toBe('Second')
      expect(getValueAt('../../name')).toBe('Ann')
      expect(getValueAt('../../../../name')).toBe('City Library')
      expect(getValueAt('/authors/0/books/1/tags')).toEqual([])
    })

    it(`returns undefined for values that aren't there`, () => {
      const { getValueAt } = createBookContext()
      expect(getValueAt('subtitle')).toBe(undefined)
      expect(getValueAt('../5/title')).toBe(undefined)
    })

    it('throws for paths above the root', () => {
      const { getValueAt } = createBookContext()
      expect(() => getValueAt('../../../../../name')).toThrow(
        `Invalid data path: 'authors/0/books/0/../../../../../name' leads ` +
        `above the root.`
      )
    })

    it('reads the edited data in nested lists, reactively', async () => {
      const { data } = await mountSchema({
        schema: {
          fields: {
            styles: {
              type: 'list',
              inlined: true,
              form: {
                type: 'form',
                fields: {
                  font: { type: 'text' },
                  slices: {
                    type: 'list',
                    inlined: true,
                    form: {
                      type: 'form',
                      fields: {
                        font: {
                          type: 'text',
                          computeValue: ({ getValueAt }: SchemaContext) =>
                            getValueAt('../../font')
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        },
        data: { styles: [{ font: 'Sans', slices: [{}] }] }
      })
      const [style] = data.styles
      expect(style.slices[0].font).toBe('Sans')
      style.font = 'Serif'
      await nextTick()
      expect(style.slices[0].font).toBe('Serif')
    })
  })

  describe('createForSchema()', () => {
    it('creates the context of a component before it is rendered', () => {
      const rootData = createLibrary()
      const [book] = rootData.authors[0].books
      const schema = { type: 'text' }
      const context = SchemaContext.createForSchema(null, {
        schema,
        name: 'title',
        data: book,
        dataPath: 'authors/0/books/0/title',
        rootData
      })
      expect(context.schema).toBe(schema)
      expect(context.item).toBe(book)
      expect(context.value).toBe('First')
      book.title = 'Changed'
      expect(context.value).toBe('Changed')
    })

    it('has no value for unnested components', () => {
      const book = { title: 'First' }
      const context = SchemaContext.createForSchema(null, {
        schema: { type: 'section' },
        name: 'details',
        data: book,
        dataPath: '',
        rootData: book
      })
      expect(context.item).toBe(book)
      expect(context.value).toBe(undefined)
    })

    it(`has no value for nested components without a name`, () => {
      // Without a name, the value must not be read from `data['undefined']`:
      const book = { undefined: 'Stray' }
      const context = SchemaContext.createForSchema(null, {
        schema: { type: 'text' },
        data: book,
        dataPath: '',
        rootData: book
      })
      expect(context.value).toBe(undefined)
    })
  })

  describe('createChildContext()', () => {
    const rootData = createLibrary()
    const [author] = rootData.authors
    const createAuthorContext = (schema: Schema) =>
      SchemaContext.createForSchema(null, {
        schema,
        name: 'books',
        data: author,
        dataPath: 'authors/0/books',
        rootData
      })

    it('reads the data of nested components from their values', () => {
      // E.g. nested sections, that store their components in an object:
      const books = { type: 'section', nested: true }
      const child = createAuthorContext(books).createChildContext(
        { type: 'text' },
        '0'
      )
      expect(child.item).toBe(author.books)
      expect(child.dataPath).toBe('authors/0/books/0')
      expect(child.value).toBe(author.books[0])
      expect(child.rootItem).toBe(rootData)
    })

    it('shares the data of unnested components', () => {
      const section = { type: 'section' }
      const parent = SchemaContext.createForSchema(null, {
        schema: section,
        name: 'details',
        data: author,
        dataPath: 'authors/0',
        rootData
      })
      const child = parent.createChildContext({ type: 'text' }, 'name')
      expect(child.item).toBe(author)
      expect(child.dataPath).toBe('authors/0/name')
      expect(child.value).toBe('Ann')
      // Unnested children keep the data path of their parent:
      const unnested = parent.createChildContext({ type: 'section' }, 'inner')
      expect(unnested.dataPath).toBe('authors/0')
      expect(unnested.item).toBe(author)
    })

    it('uses the item of contexts without a schema', () => {
      // E.g. the contexts of menus and panels:
      const context = new SchemaContext(null, {
        data: author,
        rootData,
        dataPath: 'authors/0',
        nested: false
      })
      const child = context.createChildContext({ type: 'text' }, 'name')
      expect(child.item).toBe(author)
      expect(child.value).toBe('Ann')
    })
  })
})
