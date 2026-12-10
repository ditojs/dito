import { toRaw } from 'vue'
import { flushPromises } from '@vue/test-utils'
import {
  mountAdmin,
  mountSchema,
  mountForm,
  isView,
  type Vm,
  type MountResult
} from '../test/mount.ts'
import type { SchemaContext } from '../../types/index.d.ts'

describe('DitoView', () => {
  it('gives each view its own data', async () => {
    const admin = await mountAdmin({
      views: {
        books: { type: 'view', fields: { title: { type: 'text' } } },
        authors: { type: 'view', fields: { name: { type: 'text' } } }
      }
    })
    await admin.navigate('/books')
    const booksView = admin.getRouteComponent(isView)!
    booksView.dataContext.resetItem({ title: 'Emma' })
    await admin.navigate('/authors')
    const authorsView = admin.getRouteComponent(isView)!
    expect(authorsView).not.toBe(booksView)
    expect(authorsView.data.title).toBe(undefined)
    await admin.navigate('/books')
    const view = admin.getRouteComponent(isView)!
    expect(view).not.toBe(booksView)
    // The new view sets up its data with the defaults again:
    expect(view.data.title).toBe(null)
  })

  it('stays busy until all of its lists are loaded', async () => {
    const pendingResponses: Record<string, (response: unknown) => void> = {}
    const admin = await mountAdmin({
      views: {
        library: {
          type: 'view',
          fields: {
            search: { type: 'text' },
            refresh: { type: 'button', text: 'Refresh' },
            books: {
              type: 'list',
              resource: { path: 'books' },
              columns: { title: {} }
            },
            authors: {
              type: 'list',
              resource: { path: 'authors' },
              columns: { name: {} }
            }
          }
        }
      },
      request: ({ url }) =>
        new Promise(resolve => {
          pendingResponses[url] = resolve
        })
    })
    await admin.navigate('/library')
    const header = admin.wrapper.find('.dito-header')
    expect(Object.keys(pendingResponses).sort()).toEqual([
      '/authors',
      '/books'
    ])
    pendingResponses['/books']({ data: [] })
    await flushPromises()
    expect(header.attributes('aria-busy')).toBe('true')
    // Loading doesn't disable the components of the view:
    expect(
      admin.wrapper
        .findAll<HTMLInputElement>(
          ':is(input[name="search"], button[id$="refresh"])'
        )
        .map(({ element }) => element.disabled)
    ).toEqual([false, false])
    pendingResponses['/authors']({ data: [] })
    await flushPromises()
    expect(header.attributes('aria-busy')).toBe('false')
  })

  it('redirects to the root when its `if` hides it', async () => {
    const admin = await mountAdmin({
      views: {
        drafts: {
          type: 'view',
          if: ({ user }) => user!.username === 'editor',
          fields: { title: { type: 'text' } }
        }
      }
    })
    await admin.navigate('/drafts')
    expect(admin.router.currentRoute.value.path).toBe('/')
    expect(admin.wrapper.find('.dito-view').exists()).toBe(false)
  })

  describe('source and resource contexts', () => {
    it('are the main source of single-component views', async () => {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              columns: { title: {} }
            }
          }
        },
        request: () => ({ data: [] })
      })
      await admin.navigate('/books')
      const view = admin.getRouteComponent(isView)!
      const list = admin.getComponent(view, 'books')!
      // Components of the view outside of the list, e.g. its schema, use the
      // source of the list, but not its resource, which no route continues:
      const { context } = admin.getSchemaComponent(view)!
      expect(context.sourceQuery).toEqual(list.sourceContext.listQuery.query)
      expect(() => context.getResourceUrl()).toThrow(
        'There is no form or list with a resource.'
      )
      expect(admin.getContext(view, 'books')!.getResourceUrl()).toBe('/books')
      expect(list.sourceContext.schema).toBe(list.schema)
    })

    it('are missing in views with multiple components', async () => {
      const admin = await mountAdmin({
        views: {
          library: {
            type: 'view',
            fields: { title: { type: 'text' } }
          }
        }
      })
      await admin.navigate('/library')
      const view = admin.getRouteComponent(isView)!
      const { context } = admin.getSchemaComponent(view)!
      expect(context.sourceQuery).toBe(null)
      expect(() => context.getResourceUrl()).toThrow(
        'There is no form or list with a resource.'
      )
    })
  })

  // The components of views hold their data paths relative to the view's data,
  // which is their root item also when the view has no resource.
  describe('root items of components', () => {
    const fields = {
      venue: { type: 'text' },
      headline: {
        type: 'text',
        if: ({ rootItem }: SchemaContext) => !!rootItem?.venue
      },
      address: {
        type: 'section',
        nested: true,
        fields: { city: { type: 'text' } }
      }
    }
    const data = {
      venue: 'Bakery',
      headline: 'Fresh',
      address: { city: 'Basel' }
    }

    function expectRootItems(
      view: Vm,
      {
        getComponent,
        getContext
      }: Pick<MountResult, 'getComponent' | 'getContext'>
    ) {
      const venue = getContext('venue')!
      expect(toRaw(venue.rootItem)).toBe(toRaw(view.data))
      expect(toRaw(venue.item)).toBe(toRaw(view.data))
      // The `if` of components sees the root item before they are rendered:
      expect(getComponent('headline')).not.toBe(null)
      const city = getContext('address/city')!
      expect(toRaw(city.rootItem)).toBe(toRaw(view.data))
      expect(toRaw(city.item)).toBe(toRaw(view.data.address))
      expect(toRaw(city.parentItem)).toBe(toRaw(view.data))
    }

    it('are the data of multi-component views without resources', async () => {
      const { routeComponent: view, ...result } = await mountSchema({
        schema: { fields },
        data
      })
      expectRootItems(view, result)
    })

    it('are the data of single-component views without resources', async () => {
      const { routeComponent: view, ...result } = await mountSchema({
        schema: {
          field: { type: 'section', fields }
        },
        data
      })
      expectRootItems(view, result)
    })

    it('are the data of views with resources', async () => {
      const { routeComponent: view, ...result } = await mountSchema({
        schema: {
          fields: {
            ...fields,
            books: {
              type: 'list',
              resource: { path: 'books' },
              columns: { title: {} }
            }
          }
        },
        data,
        request: () => ({ data: [] })
      })
      expectRootItems(view, result)
    })

    it('are the data of forms with resources', async () => {
      const { routeComponent: form, getContext } = await mountForm({
        schema: { fields },
        data
      })
      expect(toRaw(getContext('venue').rootItem)).toBe(
        toRaw(form.data)
      )
      expect(toRaw(getContext('address/city').parentItem)).toBe(
        toRaw(form.data)
      )
    })

    it('resolve data paths of options in views without resources', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: {
            address: {
              type: 'section',
              nested: true,
              fields: {
                venue: {
                  type: 'select',
                  options: { dataPath: '../venues' }
                }
              }
            }
          }
        },
        data: { venues: ['Bakery', 'Library'], address: { venue: null } }
      })
      expect(getComponent('address/venue')!.options).toEqual([
        'Bakery',
        'Library'
      ])
    })

    it('are passed to callbacks in views without resources', async () => {
      const { data, routeComponent, dataModel } = await mountSchema({
        schema: {
          fields: {
            strict: { type: 'checkbox' },
            address: {
              type: 'section',
              nested: true,
              fields: {
                city: {
                  type: 'text',
                  required: ({ rootItem }: SchemaContext) => rootItem.strict
                },
                label: {
                  type: 'text',
                  computeValue: ({ rootItem }: SchemaContext) =>
                    `Strict: ${rootItem.strict}`
                },
                note: {
                  type: 'text',
                  exclude: ({ rootItem }: SchemaContext) => rootItem.strict,
                  serializeValue: ({ value, rootItem }: SchemaContext) =>
                    `${value} ${rootItem.strict}`
                }
              }
            }
          }
        },
        data: { strict: true, address: { city: null, note: 'Note' } }
      })
      expect(data.address.label).toBe('Strict: true')
      expect(routeComponent.dataContext.verify('address/city')).toBe(false)
      expect(dataModel.serializedData.value.address).not.toHaveProperty('note')
      data.strict = false
      expect(routeComponent.dataContext.verify('address/city')).toBe(true)
      expect(dataModel.serializedData.value.address.note).toBe('Note false')
    })
  })
})
