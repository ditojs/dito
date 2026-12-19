import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { html } from '@ditojs/utils'
import {
  mountAdmin,
  mountForm,
  mountSchema,
  settle,
  stubConfirm,
  unmountAdmin,
  isView,
  isForm,
  type Vm,
  type Admin,
  type RequestOptions
} from '../test/mount.ts'
import DitoListType from '../types/DitoListType.vue'
import { getTypeDescriptor } from '../utils/schema/types.ts'
import type { Data, Schema } from '../utils/types.ts'
import type {
  Columns,
  FormSchema,
  ListSchema,
  SchemaContext,
  View
} from '../schema/index.ts'

async function mountBookForm({
  itemLabel = 'title',
  chapters = [{ title: 'Tom & Jerry <img src=x>' }]
}: { itemLabel?: ListSchema['itemLabel']; chapters?: Data[] } = {}) {
  return mountForm({
    schema: {
      fields: {
        chapters: {
          type: 'list',
          inlined: true,
          deletable: true,
          itemLabel,
          form: {
            type: 'form',
            label: 'Chapter',
            fields: { title: { type: 'text' } }
          }
        }
      }
    },
    data: { chapters }
  })
}

// Whether the inlined items of the source are opened:
function getOpenedItems(source: Vm) {
  return [...source.$el.querySelectorAll('.dito-schema-inlined')].map(
    element => element.classList.contains('dito-schema--open')
  )
}

describe('useSource()', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('deleteItem()', () => {
    it('confirms with the text and notifies with the label', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const confirm = stubConfirm()
      const { findField, data } = await mountBookForm()
      await findField('chapters').find('.dito-button--remove').trigger('click')
      await flushPromises()
      expect(confirm).toHaveBeenCalledWith(
        `Do you really want to remove Chapter 'Tom & Jerry <img src=x>'?`
      )
      expect(data.chapters).toEqual([])
      const notification = document.querySelector('.dito-notification')!
      expect(notification.querySelector('img')).toBe(null)
      const paragraphs = [...notification.querySelectorAll('p')].map(
        paragraph => paragraph.textContent
      )
      expect(paragraphs).toEqual([
        `Chapter 'Tom & Jerry <img src=x>' was removed.`,
        'Note: the parent still needs to be saved ' +
        'in order to persist this change.'
      ])
    })

    it('confirms with the labels that `itemLabel()` returns', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const messages: string[] = []
      // Closing dialogs may still show, the one being answered comes last:
      stubConfirm().mockImplementation(() => {
        const message = [
          ...document.querySelectorAll('.dito-confirm-message')
        ].at(-1)!
        messages.push(message.innerHTML)
        return true
      })
      const { findField, data } = await mountBookForm({
        itemLabel: ({ item }: SchemaContext) =>
          item.html ? html`<b>${item.title}</b>` : item.title,
        chapters: [
          { title: 'Tom & <i>Jerry</i>' },
          { title: 'Dune', html: true }
        ]
      })
      while (data.chapters.length > 0) {
        const button = findField('chapters').find('.dito-button--remove')
        await button.trigger('click')
        await flushPromises()
      }
      expect(messages).toEqual([
        'Do you really want to remove Tom &amp; &lt;i&gt;Jerry&lt;/i&gt;?',
        'Do you really want to remove <b>Dune</b>?'
      ])
    })

    it('keeps the item when cancelled', async () => {
      const confirm = stubConfirm(false)
      const { findField, data } = await mountBookForm()
      await findField('chapters').find('.dito-button--remove').trigger('click')
      await flushPromises()
      expect(confirm).toHaveBeenCalledOnce()
      expect(data.chapters).toEqual([{ title: 'Tom & Jerry <img src=x>' }])
      expect(document.querySelector('.dito-notification')).toBe(null)
    })

    it('removes the confirmed item after the list changed', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const confirm = stubConfirm()
      const { findField, data } = await mountBookForm()
      // Another item is inserted before it while the dialog is open:
      confirm.mockImplementation(() => {
        data.chapters.unshift({ title: 'Prologue' })
        return true
      })
      await findField('chapters').find('.dito-button--remove').trigger('click')
      await flushPromises()
      expect(data.chapters).toEqual([{ title: 'Prologue' }])
    })

    it('keeps an object that was replaced while confirming', async () => {
      const confirm = stubConfirm()
      const { findField, data } = await mountSchema({
        schema: {
          fields: {
            address: {
              type: 'object',
              inlined: true,
              deletable: true,
              form: {
                type: 'form',
                fields: { street: { type: 'text' } }
              }
            }
          }
        },
        data: { address: { street: 'Main St' } }
      })
      // The object is replaced while the dialog is open:
      confirm.mockImplementation(() => {
        data.address = { street: 'Side St' }
        return true
      })
      await findField('address').find('.dito-button--remove').trigger('click')
      await flushPromises()
      expect(data.address).toEqual({ street: 'Side St' })
      expect(document.querySelector('.dito-notification')).toBe(null)
    })
    it('emits `change` without making the form dirty for resources', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      stubConfirm()
      const onChange = vi.fn()
      const requests: string[] = []
      const { findField, routeComponent } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              deletable: true,
              onChange,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request(options) {
          const { method = 'get' } = options
          requests.push(`${method} ${options.url}`)
          return { data: method === 'get' ? [{ id: 7, text: 'Great' }] : {} }
        }
      })
      await findField('reviews').find('.dito-button--delete').trigger('click')
      await flushPromises()
      expect(requests).toContain('delete /items/1/reviews/7')
      expect(onChange).toHaveBeenCalledOnce()
      expect(routeComponent.routeContext.isDirty).toBe(false)
    })

    it('stays clean when deleting through resources sent with the data', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      stubConfirm()
      const { findField, routeComponent } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              exclude: false,
              deletable: true,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request: ({ method = 'get' }) => ({
          data: method === 'get' ? [{ id: 7, text: 'Great' }] : {}
        })
      })
      await findField('reviews').find('.dito-button--delete').trigger('click')
      await flushPromises()
      expect(routeComponent.routeContext.isDirty).toBe(false)
    })

    it('keeps the edits of the source when deleting through it', async () => {
      stubConfirm()
      // The list loads again after the deletion, which we hold back:
      let reload: PromiseWithResolvers<unknown> | null = null
      const { findField, data, routeComponent } = await mountForm({
        schema: {
          fields: {
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              deletable: true,
              form: { type: 'form', fields: { text: { type: 'text' } } },
              buttons: { save: { type: 'submit' } }
            }
          }
        },
        data: {},
        request: ({ method = 'get' }) =>
          method === 'delete'
            ? { data: {} }
            : (reload?.promise ?? {
                data: [
                  { id: 7, text: 'Great' },
                  { id: 8, text: 'Fine' }
                ]
              })
      })
      const { model } = routeComponent.dataContext
      const [, review] = data.reviews
      model.set(
        { data: review, name: 'text', dataPath: 'reviews/1/text' },
        'Superb'
      )
      expect(routeComponent.routeContext.isDirty).toBe(true)
      reload = Promise.withResolvers()
      await findField('reviews').find('.dito-button--delete').trigger('click')
      await flushPromises()
      expect(data.reviews).toEqual([{ id: 8, text: 'Superb' }])
      expect(routeComponent.routeContext.isDirty).toBe(true)
      reload.resolve({ data: data.reviews })
      await flushPromises()
    })

    it('numbers the items left after deleting one through the resource', async () => {
      stubConfirm()
      // The list loads again after the deletion, which we hold back:
      let reload: PromiseWithResolvers<unknown> | null = null
      const { findField, data, routeComponent } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              deletable: true,
              orderKey: 'position',
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request: ({ method = 'get' }) =>
          method === 'delete'
            ? { data: {} }
            : (reload?.promise ?? {
                data: [
                  { id: 7, text: 'Great' },
                  { id: 8, text: 'Fine' }
                ]
              })
      })
      reload = Promise.withResolvers()
      await findField('reviews').find('.dito-button--delete').trigger('click')
      await flushPromises()
      expect(data.reviews).toEqual([{ id: 8, text: 'Fine', position: 0 }])
      expect(routeComponent.dataContext.model.isEdited).toBe(false)
      reload.resolve({ data: data.reviews })
      await flushPromises()
    })

    it('removes objects deleted through their resource, staying clean', async () => {
      stubConfirm()
      let review: Data | null = { id: 7, text: 'Great' }
      const { findField, data, routeComponent } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            review: {
              type: 'object',
              resource: { path: 'review' },
              deletable: true,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request: ({ method = 'get' }) => {
          if (method === 'delete') {
            review = null
          }
          return { data: method === 'get' ? review : {} }
        }
      })
      await findField('review').find('.dito-button--delete').trigger('click')
      await flushPromises()
      expect(data.review).toBe(null)
      expect(routeComponent.routeContext.isDirty).toBe(false)
    })
  })

  it('waits for pending loads before submitting through its buttons', async () => {
    const admin = await mountAdmin({
      views: {
        books: {
          type: 'view',
          field: {
            type: 'list',
            resource: { path: 'books' },
            columns: { title: {} },
            buttons: {
              saveOrder: {
                type: 'submit',
                resource: { path: 'order', method: 'post' }
              }
            }
          }
        }
      },
      request: ({ method = 'get', data }) =>
        method === 'get' ? { data: [{ id: 1, title: 'Dune' }] } : { data }
    })
    await admin.navigate('/books')
    const view = admin.getRouteComponent(isView)!
    // E.g. a running upload:
    const upload = Promise.withResolvers<void>()
    const { model } = view.dataContext
    model.trackPendingLoad(upload.promise)
    await admin.wrapper.find('button[id$="saveOrder"]').trigger('click')
    await flushPromises()
    const isPosted = () =>
      admin.request.mock.calls.some(([{ method }]) => method === 'post')
    expect(isPosted()).toBe(false)
    upload.resolve()
    await settle(view)
    expect(isPosted()).toBe(true)
    unmountAdmin(admin)
  })

  describe('errors of items in forms of nested routes', () => {
    it('open the form of their item', async () => {
      const { admin, routeComponent } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              form: {
                type: 'form',
                fields: { title: { type: 'text' } }
              }
            }
          }
        },
        data: { chapters: [{ title: 'Arrakis' }, { title: 'Caladan' }] }
      })
      // Navigate back and forth, so that route components are replaced:
      await admin.navigate('/items/1/chapters/0')
      await admin.navigate('/items/1')
      await admin.navigate('/items/1/chapters/1')
      await admin.navigate('/items/1')
      await routeComponent.dataContext.showValidationErrors({
        'chapters/1/title': [{ message: 'is taken' }]
      })
      await flushPromises()
      expect(admin.router.currentRoute.value.path).toBe('/items/1/chapters/1')
      const chapterForm = admin.getRouteComponent(isForm)!
      expect(chapterForm).not.toBe(routeComponent)
      expect(chapterForm.data).toEqual({ title: 'Caladan' })
      const { model } = chapterForm.dataContext
      expect(model.errors.get('chapters/1/title')).toEqual([
        { message: 'is taken' }
      ])
    })
  })

  describe('defaultSort', () => {
    async function mountBooksView(columns: Columns) {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              columns
            }
          }
        },
        request: () => ({ data: [{ id: 1, title: 'Emma', year: 1815 }] })
      })
      await admin.navigate('/books')
      const loadQueries = admin.request.mock.calls
        .map(([options]) => options)
        .filter(({ url }) => url === '/books')
        .map(({ query }) => query)
      return { admin, loadQueries }
    }

    it('orders by the first column with `defaultSort` in its direction', async () => {
      const { admin, loadQueries } = await mountBooksView({
        title: { sortable: true },
        year: { sortable: true, defaultSort: 'desc' }
      })
      expect(admin.router.currentRoute.value.query).toEqual({
        order: 'year desc'
      })
      expect(loadQueries).toEqual([{ order: 'year desc' }])
      expect(
        admin.wrapper
          .findAll('.dito-table-head th')
          .map(th => th.attributes('aria-sort'))
      ).toEqual(['none', 'descending'])
    })

    it('orders ascending with `defaultSort: true`', async () => {
      const { admin, loadQueries } = await mountBooksView({
        title: { sortable: true, defaultSort: true },
        year: { sortable: true }
      })
      expect(admin.router.currentRoute.value.query).toEqual({
        order: 'title asc'
      })
      expect(loadQueries).toEqual([{ order: 'title asc' }])
    })
  })

  describe('query', () => {
    async function mountBooksView() {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              columns: {
                title: { sortable: true, defaultSort: true }
              }
            }
          }
        },
        request: () => ({ data: [{ id: 1, title: 'Emma' }] })
      })
      await admin.navigate('/books')
      const [source] = admin.wrapper
        .findAllComponents(DitoListType)
        .map(({ vm }): Vm => vm)
      const getLoadQueries = () =>
        admin.request.mock.calls
          .map(([options]) => options)
          .filter(({ url }) => url === '/books')
          .map(({ query }) => query)
      return { admin, source, getLoadQueries }
    }

    it('loads the set query once when loading while it navigates', async () => {
      const { admin, source, getLoadQueries } = await mountBooksView()
      const loadCount = getLoadQueries().length
      source.listQuery.update({ order: 'title desc' })
      source.sourceContext.reload()
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        order: 'title desc'
      })
      expect(source.listQuery.query).toEqual({ order: 'title desc' })
      expect(getLoadQueries().slice(loadCount)).toEqual([
        { order: 'title desc' }
      ])
    })

    it('loads the stored query when the navigation fails', async () => {
      const { admin, source, getLoadQueries } = await mountBooksView()
      const loadCount = getLoadQueries().length
      admin.router.beforeEach(() => false)
      source.listQuery.update({ order: 'title desc' })
      source.sourceContext.reload()
      await flushPromises()
      expect(source.listQuery.query).toEqual({ order: 'title asc' })
      expect(getLoadQueries().slice(loadCount)).toEqual([
        { order: 'title asc' }
      ])
    })

    it('changes the query of lists without resource through the route', async () => {
      const { admin, getComponent } = await mountSchema({
        schema: {
          fields: {
            books: { type: 'list', columns: { title: { sortable: true } } }
          }
        },
        data: { books: [{ id: 1, title: 'Emma' }] }
      })
      const books = getComponent('books')!
      await books.listQuery.update({ order: 'title desc' })
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        order: 'title desc'
      })
    })

    describe('in dialogs', () => {
      async function showAuthorsDialog(admin: Admin) {
        admin.context.showDialog({
          fields: {
            authors: {
              type: 'list',
              resource: { path: 'authors' },
              columns: { name: { sortable: true } }
            }
          },
          buttons: { cancel: {} }
        })
        await flushPromises()
        const source = admin.wrapper
          .findAllComponents(DitoListType)
          .map(({ vm }): Vm => vm)
          .find(({ schema }) => schema.name === 'authors')!
        const getLoadQueries = () =>
          admin.request.mock.calls
            .map(([options]) => options)
            .filter(({ url }) => url === '/authors')
            .map(({ query }) => query)
        return { source, getLoadQueries }
      }

      it(`doesn't load the query of the route`, async () => {
        const { admin } = await mountBooksView()
        await admin.navigate('/books?order=title+desc&page=2')
        const { getLoadQueries } = await showAuthorsDialog(admin)
        expect(getLoadQueries()).toEqual([{}])
        expect(admin.router.currentRoute.value.query).toEqual({
          order: 'title desc',
          page: '2'
        })
      })

      it('loads its changed query without navigating', async () => {
        const { admin } = await mountBooksView()
        const { source, getLoadQueries } = await showAuthorsDialog(admin)
        await source.listQuery.update({ order: 'name asc' })
        await flushPromises()
        expect(getLoadQueries()).toEqual([{}, { order: 'name asc' }])
        expect(admin.router.currentRoute.value.query).toEqual({
          order: 'title asc'
        })
      })
    })

    it(`doesn't load once unmounted when the navigation fails`, async () => {
      const { admin, source, getLoadQueries } = await mountBooksView()
      const loadCount = getLoadQueries().length
      let rejectNavigation!: () => void
      admin.router.beforeEach(
        () => new Promise(resolve => (rejectNavigation = () => resolve(false)))
      )
      source.listQuery.update({ order: 'title desc' })
      source.sourceContext.reload()
      await flushPromises()
      unmountAdmin(admin)
      rejectNavigation()
      await flushPromises()
      expect(getLoadQueries().slice(loadCount)).toEqual([])
    })
  })

  describe('context.reload()', () => {
    it('reloads the list of the button', async () => {
      let titles = ['Emma']
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              resource: { path: 'books' },
              columns: ['title'],
              buttons: {
                reload: {
                  text: 'Reload',
                  async onClick({ reload }: SchemaContext) {
                    titles = ['Emma', 'Persuasion']
                    await reload()
                  }
                }
              }
            }
          }
        },
        request: () => ({
          data: titles.map((title, index) => ({ id: index + 1, title }))
        })
      })
      const books = findField('books')
      await books
        .findAll('button')
        .find(button => button.text() === 'Reload')!
        .trigger('click')
      await flushPromises()
      expect(books.findAll('tbody tr').map(row => row.text())).toEqual([
        'Emma',
        'Persuasion'
      ])
    })

    it('throws outside of lists and objects', async () => {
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
        }
      })
      await expect(context!.reload()).rejects.toThrow(
        'Unable to reload: There is no list or object.'
      )
    })
  })

  describe('serializing', () => {
    it('serializes the items of lists without forms as copies', async () => {
      // Copying to the clipboard removes the ids of the items, which mustn't
      // remove them from the edited data:
      const { schemaComponent, data } = await mountSchema({
        schema: {
          fields: {
            authors: { type: 'list', columns: { name: {} } }
          }
        },
        data: {
          authors: [
            { id: 1, name: 'Mary Shelley' },
            { id: 2, name: 'Bram Stoker' }
          ]
        }
      })
      expect(await schemaComponent.getClipboardData()).toEqual({
        authors: [{ name: 'Mary Shelley' }, { name: 'Bram Stoker' }]
      })
      expect(data.authors).toEqual([
        { id: 1, name: 'Mary Shelley' },
        { id: 2, name: 'Bram Stoker' }
      ])
    })

    it('serializes objects without forms as copies', () => {
      const schema = { type: 'object' }
      const { serializeValue } = getTypeDescriptor(schema)!
      const value = { id: 1, name: 'Mary Shelley' }
      // @ts-expect-error The descriptor only reads the schema and the value.
      const serialized = serializeValue!({ schema, value })
      expect(serialized).toEqual(value)
      expect(serialized).not.toBe(value)
      // @ts-expect-error The descriptor only reads the schema and the value.
      expect(serializeValue!({ schema, value: null })).toBe(null)
    })
  })
  describe('loading data', () => {
    // Unlike `mountSchema()`, doesn't set the data of the view after its
    // sources loaded theirs.
    async function mountView(
      fields: Schema,
      request: (options: RequestOptions) => unknown
    ) {
      const admin = await mountAdmin({
        views: { test: { type: 'view', fields } },
        request
      })
      await admin.navigate('/test')
      const view = admin.getRouteComponent(isView)!
      await settle(view)
      return {
        data: view.data,
        getComponent: (dataPath: string) => admin.getComponent(view, dataPath),
        getContext: (dataPath: string) => admin.getContext(view, dataPath)
      }
    }

    it('sets the data of the view from objects that the list loads', async () => {
      // Controllers can send the data of a whole view, including the list:
      const { data } = await mountView(
        {
          books: {
            type: 'list',
            resource: { path: 'books' },
            columns: { title: {} }
          },
          note: { type: 'text' }
        },
        () => ({
          data: { books: [{ id: 1, title: 'Emma' }], note: 'Classics' }
        })
      )
      expect(data.books).toEqual([{ id: 1, title: 'Emma' }])
      expect(data.note).toBe('Classics')
    })

    describe('deserializing', () => {
      // Stored as a list, edited as text:
      const tags = {
        type: 'text',
        deserializeValue: ({ value }: SchemaContext) => value.join(', ')
      }
      const books = {
        type: 'list',
        resource: { path: 'books' },
        form: { type: 'form', fields: { tags } }
      }

      it('deserializes the items that it loads', async () => {
        const { data } = await mountView({ books }, () => ({
          data: [{ id: 1, tags: ['novel'] }]
        }))
        expect(data.books).toEqual([{ id: 1, tags: 'novel' }])
      })

      it('deserializes the data of the view that it loads', async () => {
        const { data } = await mountView({ books, tags }, () => ({
          data: { books: [{ id: 1, tags: ['novel'] }], tags: ['classics'] }
        }))
        expect(data.books).toEqual([{ id: 1, tags: 'novel' }])
        expect(data.tags).toBe('classics')
      })

      it('lets callbacks of loaded items read their parent items', async () => {
        const genres: unknown[] = []
        const { data } = await mountView(
          {
            books: {
              type: 'list',
              resource: { path: 'books' },
              form: {
                type: 'form',
                fields: {
                  chapters: {
                    type: 'list',
                    form: {
                      type: 'form',
                      fields: {
                        mood: {
                          type: 'select',
                          options: ['Dark', 'Light'],
                          multiple: (context: SchemaContext) => {
                            genres.push(context.getValueAt('../../genre'))
                            return false
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          () => ({
            data: [
              {
                id: 1,
                genre: { moods: ['Dark', 'Light'] },
                chapters: [{ mood: 'Dark' }]
              }
            ]
          })
        )
        expect(genres[0]).toEqual({ moods: ['Dark', 'Light'] })
        expect(data.books[0].chapters).toEqual([{ mood: 'Dark' }])
      })
    })

    it('ignores objects that lists in forms load', async () => {
      const { data, getComponent } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: '/reviews' },
              columns: { text: {} }
            }
          }
        },
        data: { title: 'Orlando' },
        request: () => ({ data: { reviews: [{ id: 1, text: 'Great' }] } })
      })
      expect(getComponent('reviews')!.listData).toEqual([])
      expect(data).toEqual({ id: 1, title: 'Orlando' })
    })

    it('loads objects through the resource of object sources', async () => {
      const { getComponent, getContext } = await mountView(
        {
          publisher: {
            type: 'object',
            resource: { path: 'publisher' },
            form: { type: 'form', fields: { name: { type: 'text' } } }
          }
        },
        () => ({ data: { id: 1, name: 'Penguin' } })
      )
      const publisher = getComponent('publisher')!
      expect(getContext('publisher').value).toEqual({ id: 1, name: 'Penguin' })
      expect(publisher.objectData).toEqual({ id: 1, name: 'Penguin' })
    })

    it('loads its list again after an item was saved in its form', async () => {
      const requests: string[] = []
      const { admin } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              editable: true,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request({ method = 'get', url, data }) {
          requests.push(`${method} ${url}`)
          return { data: method === 'get' ? [{ id: 7, text: 'Great' }] : data }
        }
      })
      await admin.navigate('/items/1/reviews/7')
      const form = admin.getRouteComponent(isForm)!
      await settle(form)
      requests.length = 0
      form.$el.querySelector('.dito-buttons--main [type="submit"]').click()
      await settle(form)
      expect(requests).toEqual([
        'patch /items/1/reviews/7', 'get /items/1/reviews'
      ])
    })

    it('unwraps list results before views compute their values', async () => {
      const computed: unknown[] = []
      const admin = await mountAdmin({
        views: {
          library: {
            type: 'view',
            fields: {
              books: {
                type: 'list',
                resource: { path: 'books' },
                paginate: 2,
                columns: { title: {} }
              },
              titles: {
                type: 'text',
                computeValue: ({ item }: SchemaContext) => {
                  computed.push(item.books)
                  return item.books?.map(({ title }: Data) => title).join(', ')
                }
              },
              amount: { type: 'number' }
            }
          }
        },
        // The server can send the whole data of the view:
        request: () => ({
          data: {
            books: { results: [{ id: 1, title: 'Emma' }], total: 7 },
            amount: 7
          }
        })
      })
      await admin.navigate('/library')
      const view = admin.getRouteComponent(isView)!
      await settle(view)
      expect(view.dataContext.data).toMatchObject({
        books: [{ id: 1, title: 'Emma' }],
        titles: 'Emma',
        amount: 7
      })
      expect(admin.getComponent(view, 'books')!.total).toBe(7)
      expect(computed).not.toContainEqual(
        expect.objectContaining({ total: 7 })
      )
    })
  })

  describe('scopes', () => {
    it('loads the scope marked as `defaultScope` by default', async () => {
      const request = vi.fn(() => ({ data: [] }))
      const { getComponent } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              resource: { path: 'books' },
              scopes: { all: {}, recent: { defaultScope: true } },
              columns: { title: {} }
            }
          }
        },
        request
      })
      expect(getComponent('books')!.listQuery.query.scope).toBe('recent')
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ url: '/books', query: {} })
      )
    })

    it('defaults to the first scope', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              scopes: { all: {}, recent: {} },
              columns: { title: {} }
            }
          }
        }
      })
      expect(getComponent('books')!.listQuery.query.scope).toBe('all')
    })

    it('omits undefined entries from scope filters', async () => {
      const request = vi.fn(() => ({ data: [] }))
      await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              resource: { path: 'books' },
              scopes: {
                active: {
                  filter: () => ({ status: 'active', authorId: undefined })
                }
              },
              columns: { title: {} }
            }
          }
        },
        request
      })
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: '/books',
          query: { filter: ['status:"active"'] }
        })
      )
    })
  })

  describe('wrapPrimitives', () => {
    it('edits primitive values through wrapped items', async () => {
      const { getComponent, data, settle } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              wrapPrimitives: 'tag',
              form: { type: 'form', fields: { tag: { type: 'text' } } }
            }
          }
        },
        data: { tags: ['fiction', 'classic'] }
      })
      const tags = getComponent('tags')!
      expect(tags.listData).toEqual([{ tag: 'fiction' }, { tag: 'classic' }])
      const item = tags.sourceContext.createItem(tags.schema.form)
      item.tag = 'romance'
      await settle()
      expect(tags.listData).toHaveLength(3)
      expect(data.tags).toEqual(['fiction', 'classic', 'romance'])
    })
  })

  describe('createItem()', () => {
    it('inserts items at the index and opens collapsible ones', async () => {
      const { getComponent, data, settle } = await mountSchema({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              collapsible: true,
              collapsed: true,
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        data: { chapters: [{ title: 'One' }, { title: 'Three' }] }
      })
      const chapters = getComponent('chapters')!
      const { sourceContext, schema } = chapters
      const item = sourceContext.createItem(schema.form, null, 1)
      item.title = 'Two'
      await settle()
      expect(data.chapters.map(({ title }: Data) => title)).toEqual([
        'One',
        'Two',
        'Three'
      ])
      expect(getOpenedItems(chapters)).toEqual([false, true, false])
    })
  })

  describe('createItem() at the end', () => {
    it('opens the appended item of collapsible lists', async () => {
      const { getComponent, settle } = await mountSchema({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              collapsible: true,
              collapsed: true,
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        data: { chapters: [{ title: 'One' }] }
      })
      const chapters = getComponent('chapters')!
      chapters.sourceContext.createItem(chapters.schema.form)
      await settle()
      expect(getOpenedItems(chapters)).toEqual([false, true])
    })
  })

  describe('deleteItem() with resources', () => {
    const mountReviews = (
      reviews: Data[],
      request: ((options: RequestOptions) => void) | null = null
    ) =>
      mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            reviews: {
              type: 'list',
              resource: { path: 'reviews' },
              deletable: true,
              form: { type: 'form', fields: { text: { type: 'text' } } }
            }
          }
        },
        data: { title: 'Orlando' },
        request: options => {
          const { method = 'get' } = options
          request?.(options)
          return { data: method === 'get' ? reviews : {} }
        }
      })

    const getDeleteRequests = (request: Admin['request']) =>
      request.mock.calls.filter(([{ method }]) => method === 'delete')

    it('ignores missing items', async () => {
      const { getComponent, request } = await mountReviews([])
      await getComponent('reviews')!.deleteItem(null, 0)
      expect(getDeleteRequests(request)).toEqual([])
    })

    it(`doesn't delete items removed while confirming`, async () => {
      const confirm = stubConfirm()
      const { getComponent, request } = await mountReviews([
        { id: 7, text: 'Great' }
      ])
      const reviews = getComponent('reviews')!
      const [item] = reviews.listData
      confirm.mockImplementation(() => {
        reviews.listData = []
        return true
      })
      await reviews.deleteItem(item, 0)
      await flushPromises()
      expect(getDeleteRequests(request)).toEqual([])
    })

    it(`doesn't delete items without ids through the resource`, async () => {
      stubConfirm()
      const { getComponent, request } = await mountReviews([{ text: 'New' }])
      const reviews = getComponent('reviews')!
      await reviews.deleteItem(reviews.listData[0], 0)
      await flushPromises()
      expect(getDeleteRequests(request)).toEqual([])
      expect(reviews.listData).toEqual([{ text: 'New' }])
    })
  })

  describe('routes', () => {
    const createChapterForm = (): FormSchema => ({
      type: 'form',
      fields: { title: { type: 'text' } }
    })

    const createChaptersSchema = (schema: Schema = {}): ListSchema => ({
      type: 'list',
      editable: true,
      form: createChapterForm(),
      ...schema
    })

    const chapters = [{ title: 'Prologue' }, { title: 'Epilogue' }]

    // Mounts the `test` view with the properties of `viewSchema` next to the
    // other `views`, and sets its `data`. Returns the admin and the view.
    async function mountView(
      viewSchema: Schema,
      data: Data,
      {
        views,
        ...options
      }: { views?: Record<string, View> } & Omit<
        Parameters<typeof mountAdmin>[0],
        'views'
      > = {}
    ) {
      const admin = await mountAdmin({
        views: { ...views, test: { type: 'view', ...viewSchema } },
        ...options
      })
      await admin.navigate('/test')
      const view = admin.getRouteComponent(isView)!
      view.dataContext.resetItem(data)
      await settle(view)
      return { admin, view }
    }

    // Navigates to `path` and returns the data of the form that opens there,
    // or `undefined` without a form.
    async function getFormData(admin: Admin, path: string) {
      await admin.navigate(path)
      const form = admin.getRouteComponent(isForm)
      if (form) await settle(form)
      return form?.data
    }

    it('links the items of lists with resources in inlined objects by id', async () => {
      const reviews = [
        { id: 7, title: 'Early' },
        { id: 9, title: 'Late' }
      ]
      const { admin, findField, settle } = await mountForm({
        schema: {
          fields: {
            meta: {
              type: 'object',
              fields: {
                reviews: {
                  type: 'list',
                  resource: { path: 'reviews' },
                  editable: true,
                  form: {
                    type: 'form',
                    fields: { title: { type: 'text' } }
                  }
                }
              }
            }
          }
        },
        data: { title: 'Emma', meta: {} },
        request: ({ url }) => ({
          data: url.endsWith('/9')
            ? reviews[1]
            : url.endsWith('/reviews')
              ? reviews
              : null
        })
      })
      await findField('meta')
        .findAll('.dito-button--edit')[1]
        .trigger('click')
      await settle()
      expect(admin.router.currentRoute.value.path).toBe(
        '/items/1/meta/reviews/9'
      )
      const form = admin.getRouteComponent(
        it => isForm(it) && it.routeContext.path.endsWith('/9')
      )!
      expect(form.data).toEqual({ id: 9, title: 'Late' })
    })

    it('stops forms that contain themselves at their `maxDepth`', async () => {
      const categoryForm: Schema = {
        type: 'form',
        fields: { name: { type: 'text' } }
      }
      categoryForm.fields.subcategories = {
        type: 'list',
        editable: true,
        maxDepth: 2,
        form: categoryForm
      }
      const category = {
        id: 1,
        name: 'Food',
        subcategories: [
          { name: 'Fruit', subcategories: [{ name: 'Apples' }] }
        ]
      }
      const admin = await mountAdmin({
        views: {
          categories: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'categories' },
              form: categoryForm
            }
          }
        },
        request: ({ url }) => ({
          data: url === '/categories/1' ? category : [category]
        })
      })
      const getFormLists = async (path: string) => {
        await admin.navigate(path)
        const form = admin.getRouteComponent(isForm)!
        await settle(form)
        return form.$el.querySelectorAll('.dito-list').length
      }
      expect(await getFormLists('/categories/1/subcategories/0')).toBe(1)
      expect(
        await getFormLists('/categories/1/subcategories/0/subcategories/0')
      ).toBe(0)
    })

    it('renders the lists in inlined objects without routes', async () => {
      const { admin } = await mountForm({
        schema: {
          fields: {
            meta: {
              type: 'object',
              fields: { notes: { type: 'list', itemLabel: 'text' } }
            }
          }
        },
        data: { meta: { notes: [{ text: 'Late' }] } }
      })
      expect(admin.wrapper.find('.dito-list').text()).toContain('Late')
    })

    it('opens the nested forms of forms shared by several lists', async () => {
      const bookForm: FormSchema = {
        type: 'form',
        fields: { chapters: createChaptersSchema() }
      }
      const createView = (path: string): View => ({
        type: 'view',
        field: { type: 'list', resource: { path }, form: bookForm }
      })
      const admin = await mountAdmin({
        views: { books: createView('books'), drafts: createView('drafts') },
        request: ({ url }) => ({
          data: { id: 1, chapters: [{ title: url }] }
        })
      })
      expect(await getFormData(admin, '/books/1/chapters/0')).toEqual({
        title: '/books/1'
      })
      expect(await getFormData(admin, '/drafts/1/chapters/0')).toEqual({
        title: '/drafts/1'
      })
    })

    it('opens the forms of items of lists with a `path`', async () => {
      const { admin } = await mountView(
        { fields: { chapters: createChaptersSchema({ path: 'parts' }) } },
        { chapters }
      )
      expect(await getFormData(admin, '/test/parts/1')).toEqual({
        title: 'Epilogue'
      })
    })

    it('opens the forms of items of lists in nested sections', async () => {
      const { admin } = await mountView(
        {
          fields: {
            book: {
              type: 'section',
              nested: true,
              fields: { chapters: createChaptersSchema() }
            }
          }
        },
        { book: { chapters } }
      )
      expect(await getFormData(admin, '/test/book/chapters/1')).toEqual({
        title: 'Epilogue'
      })
    })

    it('opens the forms of items of lists with normalized paths', async () => {
      const { admin } = await mountView(
        { fields: { tableOfURLs: createChaptersSchema() } },
        { tableOfURLs: chapters },
        { api: { normalizePaths: true } }
      )
      expect(await getFormData(admin, '/test/table-of-urls/1')).toEqual({
        title: 'Epilogue'
      })
    })

    it('links the items of lists in sections of single-component views', async () => {
      const { admin, view } = await mountView(
        {
          field: {
            type: 'section',
            fields: { chapters: createChaptersSchema() }
          }
        },
        { chapters }
      )
      const list = admin.getComponent(view, 'chapters')!
      const path = list.getEditPath(1)
      expect(await getFormData(admin, path)).toEqual({ title: 'Epilogue' })
    })

    it('links the items of lists in inlined objects to their forms', async () => {
      const { admin, view } = await mountView(
        {
          fields: {
            book: {
              type: 'object',
              fields: { chapters: createChaptersSchema() }
            }
          }
        },
        { book: { chapters } }
      )
      const list = admin.getComponent(view, 'book/chapters')!
      const path = list.getEditPath(1)
      expect(await getFormData(admin, path)).toEqual({ title: 'Epilogue' })
    })

    describe('of sources in views', () => {
      // Mounts a `books` view with a paginated list of `books`, whose loads
      // the returned `getListQueries()` lists:
      async function mountBooksView(path: string) {
        const admin = await mountAdmin({
          views: {
            books: {
              type: 'view',
              field: {
                type: 'list',
                resource: { path: 'books' },
                paginate: 2,
                filters: { title: { filter: 'text' } },
                editable: true,
                form: createChapterForm()
              }
            }
          },
          request: ({ url, query }) => ({
            data:
              url === '/books'
                ? {
                    results: [
                      { id: 1, title: `Page ${(query as Data).range}` }
                    ],
                    total: 9
                  }
                : { id: 7, title: 'Late' }
          })
        })
        await admin.navigate(path)
        const getListQueries = () =>
          admin.request.mock.calls
            .map(([options]) => options)
            .filter(({ url }) => url === '/books')
            .map(({ query }) => query)
        return { admin, getListQueries }
      }

      it(`open forms of items that aren't loaded, without loading the list`, async () => {
        const { admin, getListQueries } = await mountBooksView('/books/7')
        const form = admin.getRouteComponent(isForm)!
        await settle(form)
        expect(form.data).toEqual({ id: 7, title: 'Late' })
        expect(getListQueries()).toEqual([])
        await form.routeContext.close()
        await flushPromises()
        expect(admin.router.currentRoute.value.path).toBe('/books')
        expect(getListQueries()).toEqual([{ range: '0,1' }])
      })

      it('hide the panels of the list while the form is open', async () => {
        const { admin } = await mountBooksView('/books')
        const findFilters = () =>
          admin.wrapper.find('.dito-panel[aria-label="Filters"]')
        expect(findFilters().exists()).toBe(true)
        await admin.navigate('/books/7')
        expect(findFilters().exists()).toBe(false)
      })

      it('return to the query of the list when the form closes', async () => {
        const { admin, getListQueries } = await mountBooksView('/books?page=2')
        await admin.navigate('/books/7')
        const form = admin.getRouteComponent(isForm)!
        await settle(form)
        await form.routeContext.close()
        await flushPromises()
        expect(admin.router.currentRoute.value.fullPath).toBe('/books?page=2')
        expect(getListQueries()).toEqual([{ range: '4,5' }])
      })

      it('keep the forms of objects that share the path of their view', async () => {
        const admin = await mountAdmin({
          views: {
            settings: {
              type: 'view',
              field: {
                type: 'object',
                resource: { path: 'settings' },
                form: {
                  type: 'form',
                  fields: {
                    owner: {
                      type: 'object',
                      creatable: true,
                      form: createChapterForm()
                    }
                  }
                }
              }
            }
          },
          request: () => ({ data: { id: 1, owner: null } })
        })
        await admin.navigate('/settings')
        const form = admin.getRouteComponent(isForm)!
        await settle(form)
        expect(form.routeContext.path).toBe('/settings')
        await admin.navigate('/settings/owner/create')
        expect(admin.getRouteComponents(isForm)[0]).toBe(form)
        const loads = admin.request.mock.calls.filter(
          ([{ url }]) => url === '/settings'
        )
        expect(loads).toHaveLength(1)
      })

      it('open the forms of lists in the items of inlined lists', async () => {
        const { admin, view } = await mountView(
          {
            fields: {
              books: {
                type: 'list',
                inlined: true,
                form: {
                  type: 'form',
                  fields: { chapters: createChaptersSchema() }
                }
              }
            }
          },
          { books: [{ chapters: [] }, { chapters }] }
        )
        const list = admin.getComponent(view, 'books/1/chapters')!
        expect(list.getEditPath(1)).toBe('/test/books/1/chapters/1')
        expect(await getFormData(admin, '/test/books/1/chapters/1')).toEqual({
          title: 'Epilogue'
        })
      })
    })

    it('return to the query of lists in forms when their nested forms close', async () => {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              form: {
                type: 'form',
                fields: {
                  reviews: {
                    type: 'list',
                    resource: { path: 'reviews' },
                    paginate: 2,
                    editable: true,
                    form: createChapterForm()
                  }
                }
              }
            }
          }
        },
        request: ({ url }) => ({
          data:
            url === '/books/1'
              ? { id: 1 }
              : url === '/books/1/reviews'
                ? { results: [{ id: 9, title: 'Good' }], total: 9 }
                : { id: 9, title: 'Good' }
        })
      })
      await admin.navigate('/books/1?page=2')
      const nested = await getFormData(admin, '/books/1/reviews/9')
      expect(nested).toEqual({ id: 9, title: 'Good' })
      await admin.getRouteComponent(isForm)!.routeContext.close()
      await flushPromises()
      expect(admin.router.currentRoute.value.fullPath).toBe('/books/1?page=2')
    })

    describe('of lists linked to views', () => {
      // Mounts a `books` view with a list that edits the books in its form,
      // and the `test` view with a list linked to the `books` view.
      async function mountLinkedList() {
        const { admin, view } = await mountView(
          {
            fields: {
              books: {
                type: 'list',
                view: 'books',
                editable: true,
                creatable: true
              }
            }
          },
          { books: [{ id: 5, title: 'Emma' }] },
          {
            views: {
              books: {
                type: 'view',
                fields: {
                  items: {
                    type: 'list',
                    resource: { path: 'books' },
                    form: createChapterForm()
                  }
                }
              }
            },
            request: () => ({ data: [] })
          }
        )
        return admin.getComponent(view, 'books')!
      }

      it('link the items to the forms in multi-component views', async () => {
        const list = await mountLinkedList()
        expect(list.getEditPath(0)).toBe('/books/items/5')
      })

      it('create items in the forms of the views', async () => {
        const list = await mountLinkedList()
        expect(list.creatable).toBe(true)
        expect(list.sourceContext.createPath).toBe('/books/items/create')
      })
    })
  })

  describe('setupSchema()', () => {
    const api = { normalizePath: (path: string) => path }

    it('refuses resources of inlined lists', async () => {
      const schema = {
        type: 'list',
        inlined: true,
        resource: { path: 'books' },
        form: { type: 'form', fields: {} }
      }
      await expect(
        getTypeDescriptor(schema)!.setupSchema!({ schema, api, name: 'books' })
      ).rejects.toThrow('Nested lists cannot load data from their own')
    })

    it('refuses resources of inlined objects', async () => {
      const schema = {
        type: 'object',
        inlined: true,
        resource: { path: 'publisher' },
        form: { type: 'form', fields: {} }
      }
      await expect(
        getTypeDescriptor(schema)!.setupSchema!({
          schema,
          api,
          name: 'publisher'
        })
      ).rejects.toThrow('Nested objects cannot load data from their own')
    })

    it('refuses wrapped primitives in mutating routed forms', async () => {
      const schema = {
        type: 'list',
        wrapPrimitives: 'tag',
        mutate: true,
        form: { type: 'form', fields: { tag: { type: 'text' } } }
      }
      await expect(
        getTypeDescriptor(schema)!.setupSchema!({ schema, api, name: 'tags' })
      ).rejects.toThrow(
        `Unsupported 'mutate' in lists with 'wrapPrimitives': 'tags'.`
      )
    })
  })
})
