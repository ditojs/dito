import { vi } from 'vitest'
import { toRaw } from 'vue'
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import {
  mountAdmin,
  mountForm,
  mountSchema,
  enterValue,
  stubConfirm,
  isForm,
  getDialogLabel,
  type Vm
} from '../test/mount.ts'
import type { Schema } from '../utils/types.ts'
import type { SchemaContext } from '../../types/index.d.ts'

describe('useSchemaContext()', () => {
  const mountLibrary = (titleSchema: Schema = {}) =>
    // Forms provide the root data, as they load it through their resource:
    mountForm({
      schema: {
        fields: {
          name: { type: 'text' },
          authors: {
            type: 'list',
            inlined: true,
            form: {
              type: 'form',
              fields: {
                name: { type: 'text' },
                books: {
                  type: 'list',
                  inlined: true,
                  form: {
                    type: 'form',
                    fields: { title: { type: 'text', ...titleSchema } }
                  }
                }
              }
            }
          }
        }
      },
      data: {
        name: 'City Library',
        // Data that the schema doesn't define, and serializing removes:
        notes: 'Closed on Sundays',
        authors: [
          {
            id: 1,
            name: 'Jane Austen',
            books: [
              { id: 1, title: 'Emma' },
              { id: 2, title: 'Persuasion' }
            ]
          }
        ]
      }
    })

  it('provides the item and parent item of components', async () => {
    const { getContext, data } = await mountLibrary()
    const context = getContext('authors/0/books/1/title')
    const author = data.authors[0]
    expect(toRaw(context.item)).toBe(toRaw(author.books[1]))
    // The parent item skips the arrays that hold the items:
    expect(toRaw(context.parentItem)).toBe(toRaw(author))
    expect(toRaw(context.rootItem)).toBe(toRaw(data))
    expect(context.name).toBe('title')
    expect(context.value).toBe('Persuasion')
  })

  it('has no parent item at the root', async () => {
    const { getContext, data } = await mountLibrary()
    const context = getContext('name')
    expect(toRaw(context.item)).toBe(toRaw(data))
    expect(context.parentItem).toBe(null)
  })

  it('provides the serialized item and root item of components', async () => {
    const { getContext } = await mountLibrary()
    const context = getContext('authors/0/books/1/title')
    expect(context.serializedItem).toEqual({ id: 2, title: 'Persuasion' })
    // The serialized root item is found through the parent schema components,
    // and contains only the data that the schemas define:
    expect(context.serializedRootItem).toEqual({
      id: 1,
      name: 'City Library',
      authors: [
        {
          id: 1,
          name: 'Jane Austen',
          books: [
            { id: 1, title: 'Emma' },
            { id: 2, title: 'Persuasion' }
          ]
        }
      ]
    })
    expect(getContext('name').serializedRootItem).toEqual(
      context.serializedRootItem
    )
  })

  describe('the serialized item in callbacks', () => {
    // Mounts the library with `callback` on the titles of the books, which
    // returns `value`, and returns the serialized items that it received for
    // the title of the first book.
    async function getSerializedItems(callback: string, value: unknown) {
      const serializedItems: unknown[] = []
      await mountLibrary({
        [callback]: ({ serializedItem, dataPath }: SchemaContext) => {
          if (dataPath === 'authors/0/books/0/title') {
            serializedItems.push(serializedItem)
          }
          return value
        }
      })
      return serializedItems
    }

    it('is the serialized item of the component in `if`', async () => {
      const serializedItems = await getSerializedItems('if', true)
      expect(serializedItems.length).toBeGreaterThan(0)
      for (const serializedItem of serializedItems) {
        expect(serializedItem).toEqual({ id: 1, title: 'Emma' })
      }
    })

    it('is the serialized item of the component in `computeValue()`', async () => {
      const serializedItems = await getSerializedItems(
        'computeValue',
        undefined
      )
      expect(serializedItems.length).toBeGreaterThan(0)
      for (const serializedItem of serializedItems) {
        expect(serializedItem).toEqual({ id: 1, title: 'Emma' })
      }
    })

    it('is serialized once until the data changes', async () => {
      // Callbacks may read the serialized items reactively, e.g. for prices, so
      // the serializing must not run again on every read. It serializes the
      // titles of both books each time:
      const serializeValue = vi.fn(({ value }) => value)
      const { getContext, data } = await mountLibrary({ serializeValue })
      const context = getContext('authors/0/books/1/title')
      expect(context.serializedItem).toEqual({ id: 2, title: 'Persuasion' })
      expect(context.serializedItem).toEqual({ id: 2, title: 'Persuasion' })
      expect(serializeValue).toHaveBeenCalledTimes(2)
      data.authors[0].books[1].title = 'Sanditon'
      expect(context.serializedItem).toEqual({ id: 2, title: 'Sanditon' })
      expect(serializeValue).toHaveBeenCalledTimes(4)
    })

    it('is the data being serialized in `serializeValue()`', async () => {
      const serialized: Partial<SchemaContext>[] = []
      const { getContext } = await mountLibrary({
        serializeValue: ({
          value,
          serializedItem,
          serializedRootItem
        }: SchemaContext) => {
          serialized.push({ serializedItem, serializedRootItem })
          return value
        }
      })
      const serializedRootItem = getContext('name').serializedRootItem
      expect(serialized.map(({ serializedItem }) => serializedItem)).toEqual([
        { id: 1, title: 'Emma' },
        { id: 2, title: 'Persuasion' }
      ])
      for (const entry of serialized) {
        expect(entry.serializedRootItem).toBe(serializedRootItem)
      }
    })
  })

  describe('members of forms and views', () => {
    const titleSchema = {
      fields: { title: { type: 'text', required: true } }
    }

    const chaptersSchema = {
      fields: {
        chapters: {
          type: 'list',
          creatable: true,
          form: {
            type: 'form',
            fields: { title: { type: 'text' } }
          }
        }
      }
    }

    it('tell whether the form is dirty', async () => {
      const { wrapper, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const context = getContext('title')
      expect(context.isDirty).toBe(false)
      expect(context.isCreating).toBe(false)
      await enterValue(wrapper.find('input[name="title"]'), 'Persuasion')
      expect(context.isDirty).toBe(true)
    })

    it('tell the selected tab of the form', async () => {
      const { getContext, schemaComponent } = await mountForm({
        schema: {
          tabs: {
            details: { type: 'tab', fields: { title: { type: 'text' } } },
            reviews: { type: 'tab', fields: { rating: { type: 'number' } } }
          }
        },
        data: { title: 'Emma', rating: 5 }
      })
      const context = getContext('title')
      expect(context.selectedTab).toBe('details')
      schemaComponent.selectTab('reviews')
      expect(context.selectedTab).toBe('reviews')
    })

    it('have no selected tab without tabs', async () => {
      const { getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      expect(getContext('title').selectedTab).toBe(null)
    })

    it('tell whether the form creates its item', async () => {
      const { getContext } = await mountForm({ schema: titleSchema })
      expect(getContext('title').isCreating).toBe(true)
    })

    it('tell whether the view is dirty, if it can save', async () => {
      const editTitle = async (buttons: Schema) => {
        const { wrapper, getContext } = await mountSchema({
          schema: { ...titleSchema, buttons },
          data: { title: 'Emma' }
        })
        const context = getContext('title')
        expect(context.isDirty).toBe(false)
        expect(context.isCreating).toBe(false)
        await enterValue(wrapper.find('input[name="title"]'), 'Persuasion')
        return context
      }
      expect((await editTitle({ save: { type: 'submit' } })).isDirty).toBe(true)
      expect((await editTitle({ apply: { type: 'button' } })).isDirty).toBe(
        false
      )
    })

    it('belong to nested forms in their components', async () => {
      const { admin, getContext } = await mountForm({
        schema: chaptersSchema,
        data: { chapters: [{ title: 'Arrakis' }] }
      })
      const openChapterForm = async (path: string) => {
        await admin.navigate(path)
        return admin.getRouteComponent(isForm)!
      }
      const getTitleContext = (form: Vm) =>
        admin.getContext(form, `${form.dataPath}/title`)
      const newForm = await openChapterForm('/items/1/chapters/create')
      expect(getTitleContext(newForm).isCreating).toBe(true)
      const form = await openChapterForm('/items/1/chapters/0')
      const context = getTitleContext(form)
      expect(context.isCreating).toBe(false)
      await enterValue(new DOMWrapper(form.$el).find('input'), 'Caladan')
      expect(context.isDirty).toBe(true)
      // The draft of the nested form doesn't make its parent dirty:
      expect(getContext('chapters').isDirty).toBe(false)
    })

    it('validate the data and show its errors', async () => {
      const { wrapper, getContext, getErrors } = await mountForm({
        schema: titleSchema,
        data: { title: '' }
      })
      const context = getContext('title')
      expect(context.validate()).toBe(false)
      await flushPromises()
      expect(getErrors('title')).toEqual(['The Title field is required.'])
      await enterValue(wrapper.find('input[name="title"]'), 'Emma')
      expect(context.validate()).toBe(true)
    })

    it('validate or check only the values that match', async () => {
      const { getContext, getErrors } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text', required: true },
            author: { type: 'text', required: true }
          }
        },
        data: { title: 'Emma', author: '' }
      })
      const context = getContext('title')
      expect(context.isValid(/^title/)).toBe(true)
      expect(context.isValid(/^author/)).toBe(false)
      await flushPromises()
      // Checking doesn't show the errors, validating does:
      expect(getErrors('author')).toEqual([])
      expect(context.validate('author')).toBe(false)
      await flushPromises()
      expect(getErrors('author')).toEqual(['The Author field is required.'])
    })

    it('match data paths relative to their item', async () => {
      const itemSchema = {
        type: 'form',
        fields: {
          title: { type: 'text', required: true },
          check: { type: 'button' }
        }
      }
      const { admin, getContext, dataModel } = await mountForm({
        schema: {
          fields: {
            ...itemSchema.fields,
            chapters: { type: 'list', inlined: true, form: itemSchema },
            notes: { type: 'list', form: itemSchema }
          }
        },
        data: {
          title: 'Emma',
          chapters: [{ title: '' }],
          notes: [{ title: '' }]
        }
      })
      const context = getContext('check')
      const chapterContext = getContext('chapters/0/check')
      expect(context.validate('title')).toBe(true)
      expect(chapterContext.validate('title')).toBe(false)
      expect(chapterContext.isValid('/title')).toBe(true)
      expect(chapterContext.isValid('../*/title')).toBe(false)
      await flushPromises()
      expect(dataModel.errors.getDataPaths()).toEqual(['chapters/0/title'])
      chapterContext.clearErrors('title')
      expect(dataModel.errors.getDataPaths()).toEqual([])
      expect(() => context.isValid('../title')).toThrow(
        `Invalid data path: '../title' leads above the root.`
      )
      await admin.navigate('/items/1/notes/0')
      const form = admin.getRouteComponent(isForm)!
      const noteContext = admin.getContext(form, `${form.dataPath}/check`)
      expect(noteContext.validate('title')).toBe(false)
      expect(noteContext.isValid(['/title', '../0/title'])).toBe(false)
    })

    it('reset the item with data merged into it', async () => {
      const { getContext, data } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const context = getContext('title')
      context.markDirty()
      expect(context.isDirty).toBe(true)
      expect(context.resetItem({ id: 1, title: 'Persuasion' })).toBe(data)
      expect(data.title).toBe('Persuasion')
      expect(context.isDirty).toBe(false)
    })

    it('reset the item to the defaults without data', async () => {
      const { getContext, data } = await mountForm({
        schema: {
          fields: { title: { type: 'text', default: 'Untitled' } }
        },
        data: { id: 1, title: 'Emma' }
      })
      const context = getContext('title')
      expect(context.resetItem()).toBe(data)
      expect(data).toEqual({ id: 1, title: 'Untitled' })
    })

    it('close the form', async () => {
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      expect(await getContext('title').closeForm()).toBe(true)
      expect(admin.router.currentRoute.value.path).toBe('/items')
    })

    it('keep the form open when the user stays', async () => {
      const confirm = stubConfirm(false)
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const context = getContext('title')
      context.markDirty()
      expect(await context.closeForm()).toBe(false)
      expect(confirm).toHaveBeenCalledOnce()
      expect(admin.router.currentRoute.value.path).toBe('/items/1')
    })

    it('navigate', async () => {
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      expect(await getContext('title').navigate('/items')).toBe(true)
      expect(admin.router.currentRoute.value.path).toBe('/items')
    })

    it('stay when the user cancels the navigation', async () => {
      const confirm = stubConfirm(false)
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const context = getContext('title')
      context.markDirty()
      expect(await context.navigate('/items')).toBe(false)
      expect(confirm).toHaveBeenCalledOnce()
      expect(admin.router.currentRoute.value.path).toBe('/items/1')
    })

    it('fail to close forms and dialogs outside of them', async () => {
      const { getContext } = await mountSchema({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const context = getContext('title')
      expect(() => context.closeForm()).toThrow(
        'Unable to close the form: There is no form.'
      )
      expect(() => context.closeDialog()).toThrow(
        'Unable to close the dialog: There is no dialog.'
      )
    })

    // E.g. in the `if` of views, which the menu evaluates:
    it('fail to act on data outside of views, forms, dialogs and panels', async () => {
      let menuContext: SchemaContext | null = null
      await mountAdmin({
        views: {
          books: {
            type: 'view',
            if: context => {
              menuContext ??= context
              return true
            },
            fields: { title: { type: 'text' } }
          }
        }
      })
      expect(menuContext!.isDirty).toBe(false)
      expect(() => menuContext!.validate()).toThrow(
        'Unable to validate: There is no data.'
      )
      expect(() => menuContext!.isValid()).toThrow(
        'Unable to verify: There is no data.'
      )
      expect(() => menuContext!.markDirty()).toThrow(
        'Unable to mark the data dirty: There is no data.'
      )
      expect(() => menuContext!.resetItem({})).toThrow(
        'Unable to reset the item: There is no data.'
      )
    })

    it('resolve routes and read the route query', async () => {
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      await admin.navigate('/items/1?source=mail')
      const context = getContext('title')
      expect(context.routeQuery).toEqual({ source: 'mail' })
      expect(context.getRouteUrl({ path: '/items', query: { page: 2 } })).toBe(
        '/items?page=2'
      )
    })

    it('return the URL of the nearest resource', async () => {
      const { getComponent, getContext } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            chapters: {
              type: 'list',
              resource: { path: 'chapters' },
              paginate: 10,
              columns: { title: {} }
            }
          }
        },
        data: { title: 'Emma' },
        request: () => ({ data: { results: [], total: 0 } })
      })
      const { getResourceUrl } = getContext('title')
      expect(getResourceUrl()).toBe('/items/1')
      expect(getResourceUrl({ path: 'activity' })).toBe('/items/1/activity')
      // Lists with their own resource load their items from it:
      const chapters = getComponent('chapters')!
      expect(getContext('chapters').getResourceUrl()).toBe('/items/1/chapters')
      // The list's query, unlike the form's:
      chapters.listQuery.update({ page: 1 })
      await flushPromises()
      expect(getContext('chapters').sourceQuery).toMatchObject({ page: '1' })
      expect(getContext('title').sourceQuery).toBe(null)
    })

    it('return the URL of the form in lists without a resource', async () => {
      const { getContext } = await mountForm({
        schema: {
          fields: {
            notes: {
              type: 'list',
              inlined: true,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { notes: [{ text: 'Reread' }] }
      })
      expect(getContext('notes').getResourceUrl()).toBe('/items/1')
      expect(getContext('notes/0/text').getResourceUrl()).toBe(
        '/items/1'
      )
    })

    it('return the URL of the collection in creating forms', async () => {
      const { getContext } = await mountForm({ schema: titleSchema })
      expect(getContext('title').getResourceUrl()).toBe('/items')
    })

    it('fail to return the URL of the nearest resource without one', async () => {
      const { getContext } = await mountSchema({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const { getResourceUrl } = getContext('title')
      expect(() => getResourceUrl()).toThrow(
        'Unable to get the resource URL: There is no form or list with a ' +
        'resource.'
      )
      expect(getResourceUrl({ path: 'activity' })).toBe('/activity')
    })

    it('show dialogs that resolve with their result', async () => {
      const { admin, getContext } = await mountForm({
        schema: titleSchema,
        data: { title: 'Emma' }
      })
      const result = getContext('title').showDialog({
        fields: { note: { type: 'text' } },
        buttons: { cancel: {}, apply: { type: 'submit' } },
        data: { note: 'Read again' }
      })
      await flushPromises()
      await admin.wrapper.find('.dito-dialog form').trigger('submit')
      expect(await result).toEqual({ note: 'Read again' })
    })

    it('ask for confirmations from the handlers of buttons', async () => {
      let confirmation
      const { admin, findField } = await mountSchema({
        schema: {
          fields: {
            reset: {
              type: 'button',
              onClick({ confirm }: SchemaContext) {
                confirmation = confirm('Reset Dune?', { action: 'Reset' })
              }
            }
          }
        }
      })
      await findField('reset').trigger('click')
      await flushPromises()
      const dialog = admin.wrapper.find('.dito-dialog')
      expect(getDialogLabel(dialog)).toBe('Reset Dune?')
      const button = dialog.find('button[type="submit"]')
      expect(button.text()).toBe('Reset')
      await button.trigger('click')
      expect(await confirmation).toBe(true)
    })

    it('ask for values and show alerts from the handlers of buttons', async () => {
      let alerted
      const { admin, findField } = await mountSchema({
        schema: {
          fields: {
            rename: {
              type: 'button',
              async onClick({ prompt, alert }: SchemaContext) {
                const title = await prompt('Title:', { value: 'Dune' })
                alerted = alert(`Renamed to ${title}.`)
              }
            }
          }
        }
      })
      await findField('rename').trigger('click')
      await flushPromises()
      await admin.wrapper.find('.dito-dialog form').trigger('submit')
      await flushPromises()
      const dialog = admin.wrapper.findAll('.dito-dialog').at(-1)!
      expect(getDialogLabel(dialog)).toBe('Renamed to Dune.')
      await dialog.find('.dito-dialog__buttons button').trigger('click')
      expect(await alerted).toBe(undefined)
    })
  })
})
