import { vi } from 'vitest'
import { computed } from 'vue'
import { flushPromises } from '@vue/test-utils'
import SchemaContext from '../SchemaContext.ts'
import { mountAdmin, mountSchema, isView, type Vm } from '../test/mount.ts'
import type { Data } from './types.ts'
import type { Services } from './services.ts'
import type { View } from '../schema/index.ts'

describe('AdminContext', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const views: Record<string, View> = {
    library: {
      type: 'menu',
      label: 'Library',
      items: {
        books: {
          type: 'view',
          label: 'Books',
          fields: { title: { type: 'text' } }
        }
      }
    }
  }

  // Mounts an admin that logs users in with their username, and logs them in
  // without asking for their credentials.
  async function mountAdminWithLogin() {
    const admin = await mountAdmin({
      views,
      request: ({ method, url, data }) =>
        method === 'post' && url === '/users/logout'
          ? { data: { success: true } }
          : method === 'post' && url === '/users/login'
            ? { data: { user: { id: 2, username: (data as Data).username } } }
            : null
    })
    admin.context.attachDialogsAndNotifications({
      showDialog: async <$Result>() =>
        ({ username: 'reader', password: 'x' }) as $Result,
      notify: vi.fn()
    })
    return admin
  }

  it('is provided once to all components', async () => {
    const { admin, routeComponent, getContext } = await mountSchema({
      schema: { fields: { title: { type: 'text' } } }
    })
    expect(admin.root.adminContext).toBe(admin.context)
    expect(routeComponent.adminContext).toBe(admin.context)
    expect(getContext('title').api).toBe(admin.context.api)
  })

  it('says why the login dialog returns when the views fail', async () => {
    let shouldFail = false
    const admin = await mountAdmin({
      views: () => {
        if (shouldFail) throw new Error('Forbidden')
        return views
      },
      request: ({ method, url, data }) =>
        method === 'post' && url === '/users/login'
          ? { data: { user: { id: 2, username: (data as Data).username } } }
          : null
    })
    const notify = vi.fn()
    const showDialog = vi
      .fn()
      .mockResolvedValueOnce({ username: 'reader', password: 'x' })
      .mockResolvedValue(null)
    admin.context.attachDialogsAndNotifications({ showDialog, notify })
    shouldFail = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await admin.context.session.login()
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    )
    expect(showDialog).toHaveBeenCalledTimes(2)
  })

  it('provides the user reactively', async () => {
    const admin = await mountAdminWithLogin()
    const { context } = admin
    const username = computed(() => context.user?.username ?? null)
    expect(username.value).toBe('tester')
    await context.session.logout()
    expect(username.value).toBe(null)
    await context.session.login()
    expect(username.value).toBe('reader')
    await flushPromises()
    expect(admin.wrapper.find('.dito-account').text()).toBe('reader')
  })

  it('provides the views and their route tree reactively', async () => {
    const admin = await mountAdminWithLogin()
    const { context } = admin
    const viewNames = computed(() => Object.keys(context.views))
    const flattenedViewNames = computed(() =>
      Object.keys(context.flattenedViews)
    )
    const nodeCount = computed(() => context.routeTree?.nodes.length ?? 0)
    expect(viewNames.value).toEqual(['library'])
    expect(flattenedViewNames.value).toEqual(['books'])
    expect(nodeCount.value).toBe(1)
    await context.session.logout()
    expect(viewNames.value).toEqual([])
    expect(flattenedViewNames.value).toEqual([])
    expect(nodeCount.value).toBe(0)
    await context.session.login()
    expect(viewNames.value).toEqual(['library'])
    expect(flattenedViewNames.value).toEqual(['books'])
    expect(nodeCount.value).toBe(1)
  })

  it('shows the loading of the admin in the header', async () => {
    const admin = await mountAdmin({ views: {} })
    const header = admin.wrapper.find('.dito-header')
    const end = admin.context.loadingTracker.begin()
    await flushPromises()
    expect(header.attributes('aria-busy')).toBe('true')
    end()
    await flushPromises()
    expect(header.attributes('aria-busy')).not.toBe('true')
  })

  describe('in contexts', () => {
    it('provides its members to the contexts of components', async () => {
      const { admin, getContext } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const context = getContext('title')
      expect(context.user).toBe(admin.context.user)
      expect(context.api).toBe(admin.context.api)
      expect(context.views).toBe(admin.context.views)
      expect(context.flattenedViews).toBe(admin.context.flattenedViews)
    })

    it('navigates through the router of the admin', async () => {
      const admin = await mountAdmin({ views })
      await admin.navigate('/library/books?page=2')
      const view = admin.getRouteComponent(isView)!
      const { context } = admin.getSchemaComponent(view)!
      expect(context.routeQuery).toEqual({ page: '2' })
      expect(context.getRouteUrl({ path: '/library/books' })).toBe(
        '/library/books'
      )
      await context.navigate('/')
      expect(admin.router.currentRoute.value.path).toBe('/')
    })

    it('notifies and remembers it only in the context', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const { admin, getComponent, getContext } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const notify = vi.spyOn(admin.context, 'notify')
      const component = getComponent('title')!
      const context = getContext('title')
      context.notify({ type: 'info', text: 'Saved' })
      expect(notify).toHaveBeenCalledWith({ type: 'info', text: 'Saved' })
      expect(context.wasNotified).toBe(true)
      expect('wasNotified' in component).toBe(false)
      expect(
        new SchemaContext(component as Vm & Services, {}).wasNotified
      ).toBe(false)
      await flushPromises()
      expect(admin.element.querySelector('.dito-notification')).not.toBe(null)
    })
  })
})
