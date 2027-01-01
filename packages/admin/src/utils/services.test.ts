import { defineComponent, h, toRaw, type PropType } from 'vue'
import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  getResourceUrl,
  sendRequest,
  waitUntilDataModelSettled,
  type RequestServices,
  type Services
} from './services.ts'
import {
  mountForm,
  mountSchema,
  settle,
  isView,
  isForm,
  type Request
} from '../test/mount.ts'
import type { SchemaContext } from '../schema/index.ts'

// A custom component that displays the progress of a job on the server, and
// hands out its context to send the requests that poll it:
const contexts: SchemaContext[] = []
const JobProgress = defineComponent({
  props: {
    schema: { type: Object, required: true },
    context: { type: Object as PropType<SchemaContext>, required: true }
  },

  mounted() {
    contexts.push(this.context)
  },

  render: () => h('p')
})

// Returns a stub of `api.request()` whose requests are pending until
// `resolve()` is called, or until their signal aborts, like `fetch()` does.
function createPendingRequests() {
  const resolves: ((value: unknown) => void)[] = []
  const request = vi.fn(
    ({ signal }) =>
      new Promise((resolve, reject) => {
        resolves.push(resolve)
        signal?.addEventListener('abort', () => reject(signal.reason))
      })
  )
  return { request, resolve: (data: unknown) => resolves.shift()!({ data }) }
}

// Mounts `JobProgress`, which unmounts once the job is `done`, and returns the
// context of the component and the reactive data:
async function mountJobProgress(request: Request) {
  contexts.length = 0
  const { data } = await mountSchema({
    schema: {
      fields: {
        done: { type: 'checkbox' },
        progress: {
          type: 'component',
          component: JobProgress,
          if: ({ item }: SchemaContext) => !item.done
        }
      }
    },
    data: { done: false },
    request
  })
  return { context: contexts.at(-1)!, data }
}

describe('services', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('request()', () => {
    it('caches responses globally', async () => {
      const request = vi.fn(() => ({ data: { title: 'Orlando' } }))
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request
      })
      const url = 'books'
      const first = await schemaComponent.context.request({
        url,
        cache: 'global'
      })
      const second = await schemaComponent.context.request({
        url,
        cache: 'global'
      })
      expect(first).toEqual({ title: 'Orlando' })
      expect(second).toBe(first)
      expect(request).toHaveBeenCalledOnce()
    })

    it('caches responses locally within the route component', async () => {
      const request = vi.fn(() => ({ data: { title: 'Orlando' } }))
      const { admin, schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request
      })
      const url = 'books'
      const first = await schemaComponent.context.request({
        url,
        cache: 'local'
      })
      const second = await schemaComponent.context.request({
        url,
        cache: 'local'
      })
      expect(second).toBe(first)
      expect(request).toHaveBeenCalledOnce()
      // Leaving the view releases its cache with it:
      await admin.navigate('/')
      await admin.navigate('/test')
      const view = admin.getRouteComponent(isView)!
      await admin
        .getSchemaComponent(view)!
        .context.request({ url, cache: 'local' })
      expect(request).toHaveBeenCalledTimes(2)
    })

    it(`doesn't cache failed requests`, async () => {
      const request = vi
        .fn()
        .mockRejectedValueOnce(new Error('Network down'))
        .mockResolvedValueOnce({ data: { title: 'Orlando' } })
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request
      })
      const url = 'books'
      await expect(
        schemaComponent.context.request({ url, cache: 'global' })
      ).rejects.toThrow('Network down')
      expect(
        await schemaComponent.context.request({ url, cache: 'global' })
      ).toEqual({ title: 'Orlando' })
      expect(request).toHaveBeenCalledTimes(2)
    })

    it('caches the requests of different resources separately', async () => {
      const request = vi.fn(({ url }) => ({ data: { url } }))
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request
      })
      const books = 'books'
      const authors = 'authors'
      expect(
        await schemaComponent.context.request({
          resource: { path: books },
          cache: 'global'
        })
      ).toEqual({ url: `/${books}` })
      expect(
        await schemaComponent.context.request({
          resource: { path: authors },
          cache: 'global'
        })
      ).toEqual({ url: `/${authors}` })
      expect(request).toHaveBeenCalledTimes(2)
    })

    it('sends the method and query of resources given as functions', async () => {
      const request = vi.fn(() => ({ data: null }))
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request
      })
      await schemaComponent.context.request({
        resource: () => ({ path: 'books', method: 'post', query: { a: 1 } })
      })
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({ method: 'post', url: '/books?a=1' })
      )
    })

    it('passes the method of requests to resources given as functions', async () => {
      const resource = vi.fn(() => 'books')
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request: () => ({ data: null })
      })
      await schemaComponent.context.request({ resource, method: 'post' })
      expect(resource).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'post' })
      )
    })

    it('converts errors of responses with data', async () => {
      const error: Error & { response?: unknown } = new Error('Request failed')
      error.response = {
        status: 404,
        data: { message: 'Not found', type: 'NotFound' }
      }
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        request: () => Promise.reject(error)
      })
      await expect(
        schemaComponent.context.request({ url: 'books' })
      ).rejects.toMatchObject({
        message: 'Not found',
        type: 'NotFound',
        status: 404
      })
    })

    it('keeps the requests of components running when they unmount', async () => {
      const { request, resolve } = createPendingRequests()
      const { context, data } = await mountJobProgress(request)
      const read = context.request({ url: 'jobs/1' })
      await flushPromises()
      data.done = true
      await flushPromises()
      resolve({ progress: 50 })
      expect(await read).toEqual({ progress: 50 })
    })

    it('ends requests with abortOnUnmount when components unmount', async () => {
      const { request } = createPendingRequests()
      const { context, data } = await mountJobProgress(request)
      const onSettle = vi.fn()
      context
        .request({ method: 'post', url: 'jobs', abortOnUnmount: true })
        .then(onSettle, onSettle)
      await flushPromises()
      data.done = true
      await flushPromises()
      expect(request.mock.calls[0][0].signal.aborted).toBe(true)
      // The promise doesn't settle, so there's no unhandled rejection either:
      expect(onSettle).not.toHaveBeenCalled()
      expect(document.querySelector('.dito-notification')).toBeNull()
    })

    it('refuses to abort cached requests on unmount', async () => {
      const { request } = createPendingRequests()
      const { context } = await mountJobProgress(request)
      expect(() =>
        context.request({ url: 'jobs/1', cache: 'local', abortOnUnmount: true })
      ).toThrow(
        'Unable to abort cached requests on unmount, as other components ' +
        'share them.'
      )
      expect(request).not.toHaveBeenCalled()
    })

    it('rejects requests aborted through their own signal', async () => {
      const { request } = createPendingRequests()
      const { context } = await mountJobProgress(request)
      const controller = new AbortController()
      const aborted = context.request({
        url: 'jobs/1',
        signal: controller.signal,
        abortOnUnmount: true
      })
      await flushPromises()
      controller.abort()
      await expect(aborted).rejects.toThrow(
        expect.objectContaining({ name: 'AbortError' })
      )
    })
  })

  describe('format()', () => {
    it('formats with the locale and formats of the API by default', async () => {
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        api: {
          locale: 'de-DE',
          formats: { number: { minimumFractionDigits: 2 } }
        }
      })
      expect(
        schemaComponent.context.format(1234.5, { date: false, time: false })
      )
        .toBe('1.234,50')
      expect(
        schemaComponent.context.format(1234.5, {
          locale: 'en-US',
          number: { minimumFractionDigits: 1 }
        })
      ).toBe('1,234.5')
    })
  })

  describe('download()', () => {
    const mountAndCaptureClicks = async () => {
      const { schemaComponent } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const anchors: {
        href: string | null
        download: string | null
        isConnected: boolean
      }[] = []
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function (this: HTMLAnchorElement) {
          anchors.push({
            href: this.getAttribute('href'),
            download: this.getAttribute('download'),
            isConnected: this.isConnected
          })
        }
      )
      return { schemaComponent, anchors }
    }

    it('downloads a URL given as a string through the API', async () => {
      const { schemaComponent, anchors } = await mountAndCaptureClicks()
      schemaComponent.context.download('books/export.csv')
      expect(anchors).toEqual([
        {
          href: '/books/export.csv',
          download: '',
          isConnected: true
        }
      ])
      // The anchor is only in the document while it's being clicked:
      expect(document.querySelector('a[href="/books/export.csv"]'))
        .toBe(null)
    })

    it('downloads API URLs with query and filename', async () => {
      const { schemaComponent, anchors } = await mountAndCaptureClicks()
      schemaComponent.context.download({
        url: 'authors/report',
        query: { year: 2024 },
        filename: 'authors-2024.pdf'
      })
      expect(anchors).toMatchObject([
        {
          href: '/authors/report?year=2024',
          download: 'authors-2024.pdf'
        }
      ])
    })

    it('downloads blob URLs as they are', async () => {
      const { schemaComponent, anchors } = await mountAndCaptureClicks()
      const url = 'blob:http://localhost/7c2b6f1e'
      schemaComponent.context.download({ url, filename: 'recipes.json' })
      expect(anchors).toMatchObject([{ href: url, download: 'recipes.json' }])
    })
  })

  describe('waitUntilDataModelSettled()', () => {
    it('tracks pending loads in the root loading tracker', async () => {
      let resolveLoad!: () => void
      const { admin, routeComponent, data, settle } = await mountSchema({
        schema: {
          fields: {
            isbn: { type: 'text' },
            cover: {
              type: 'value',
              data: ({ item }: SchemaContext) => {
                const { isbn } = item
                return () =>
                  isbn === 'new'
                    ? new Promise(resolve => {
                        resolveLoad = () => resolve(`cover-${isbn}`)
                      })
                    : `cover-${isbn}`
              }
            }
          }
        },
        data: { isbn: 'old' }
      })
      const { dataContext } = routeComponent
      const { model: dataModel } = dataContext
      expect(data.cover).toBe('cover-old')
      dataModel.set({ data, name: 'isbn', dataPath: 'isbn' }, 'new')
      await flushPromises()
      expect(dataModel.hasPendingLoads).toBe(true)
      const tracker = admin.context.loadingTracker
      let isSettled = false
      const settled = waitUntilDataModelSettled({
        adminContext: admin.context,
        dataContext
      } as Services).then(() => (isSettled = true))
      await flushPromises()
      expect(tracker.isLoading).toBe(true)
      expect(isSettled).toBe(false)
      resolveLoad()
      await settled
      expect(tracker.isLoading).toBe(false)
      await settle()
      expect(data.cover).toBe('cover-new')
    })
  })

  // Data paths are relative to the root data of the route, also within sources
  // that load their data through their own resource.
  it('reads the root data of the route in sources with resources', async () => {
    const { admin } = await mountForm({
      schema: {
        fields: {
          chapters: {
            type: 'list',
            form: {
              type: 'form',
              fields: {
                comments: {
                  type: 'list',
                  resource: { path: 'comments' },
                  columns: { text: {} }
                }
              }
            }
          }
        }
      },
      data: { chapters: [{ title: 'Arrakis' }] },
      request: () => ({ data: [] })
    })
    await admin.navigate('/items/1/chapters/0')
    const form = admin.getRouteComponent(isForm)!
    await settle(form)
    const context = admin.getContext(form, 'chapters/0/comments')
    expect(toRaw(context.rootItem)).toBe(
      toRaw(form.dataContext.model.rootData)
    )
    expect(toRaw(context.item)).toBe(toRaw(form.data))
  })

  describe('getResourceUrl()', () => {
    it('returns null without a resource', async () => {
      const { admin } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const services = { adminContext: admin.context, resourceContext: null }
      expect(getResourceUrl(services, null as any)).toBe(null)
      expect(getResourceUrl(services, { path: 'books', query: { a: 1 } }))
        .toBe('/books?a=1')
    })

    it('reads the query of resources given as functions', async () => {
      const { admin } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const services = { adminContext: admin.context, resourceContext: null }
      const resource = () => ({ path: 'books', query: { a: 1 } })
      expect(getResourceUrl(services, resource)).toBe('/books?a=1')
    })

    it.each([
      [7, '7'],
      ['7,en', '7,en'],
      ['ada@example.com', 'ada@example.com'],
      ['a/b', 'a%2Fb'],
      ['../a\\b', '..%2Fa%5Cb'],
      ['a?b#c', 'a%3Fb%23c'],
      // Routed forms take their ids from the URL, where they're encoded:
      ['a%2Fb%20c', 'a%2Fb%20c']
    ])('keeps the member id %o in one path segment', async (id, segment) => {
      const { admin } = await mountSchema({
        schema: { fields: { title: { type: 'text' } } }
      })
      const services = { adminContext: admin.context, resourceContext: null }
      const book = { type: 'member', path: 'books', id }
      expect(getResourceUrl(services, book)).toBe(`/books/${segment}`)
      expect(getResourceUrl(services, { path: 'authors', parent: book }))
        .toBe(`/books/${segment}/authors`)
    })

    it('resolves resources in views with resources', async () => {
      const { getContext } = await mountSchema({
        schema: {
          fields: {
            authors: {
              type: 'list',
              resource: { path: 'authors' },
              columns: { name: {} }
            },
            title: { type: 'text' }
          }
        },
        request: () => ({ data: [] })
      })
      // The view has no resource to inherit:
      const context = getContext('title')
      expect(context.getResourceUrl({ path: 'books' })).toBe('/books')
    })
  })

  describe('sendRequest()', () => {
    // `state.loggedIn` ends the session, `state.allowed` refuses `/books`, and
    // `state.credentials` answers the login dialog, `null` cancels it.
    // `/slow` answers once `state.slow` resolves, with the session at the
    // time it was sent:
    const mountWithUsers = async () => {
      const state: {
        username: string
        loggedIn: boolean
        allowed: boolean
        credentials: { username: string; password: string } | null
        slow: Promise<unknown> | null
      } = {
        username: 'reader',
        loggedIn: true,
        allowed: true,
        credentials: { username: 'reader', password: 'secret' },
        slow: null
      }
      const unauthorized = () =>
        Object.assign(new Error('Unauthorized'), {
          response: { status: 401 }
        })
      const request = vi.fn(async ({ method = 'get', url, data }) => {
        const user = { id: 1, username: state.username }
        if (url === '/admins/capabilities') {
          return { data: {} }
        }
        if (url === '/admins/self') {
          return { data: state.loggedIn ? user : null }
        }
        if (url === '/admins/login') {
          state.loggedIn = true
          return { data: { user } }
        }
        if (url === '/slow') {
          const { loggedIn } = state
          await state.slow
          if (!loggedIn) {
            throw unauthorized()
          }
          return { data: 'slow' }
        }
        if (url === '/books' && !(state.loggedIn && state.allowed)) {
          throw unauthorized()
        }
        if (method === 'patch') {
          state.username = data.username
        }
        return { data: data ?? 'books' }
      })
      const result = await mountSchema({
        schema: { fields: { title: { type: 'text' } } },
        api: { users: 'admins' },
        request
      })
      const { context } = result.admin
      const getSessionRequestCount = () =>
        request.mock.calls.filter(([{ url }]) => url === '/admins/self').length
      vi.spyOn(context, 'showDialog').mockImplementation(
        async () => state.credentials
      )
      const login = vi.spyOn(context.session, 'login')
      return { ...result, request, state, login, getSessionRequestCount }
    }

    it(`doesn't fetch the session before requests`, async () => {
      const { admin, getSessionRequestCount } = await mountWithUsers()
      const count = getSessionRequestCount()
      const response = await sendRequest(
        { adminContext: admin.context } as RequestServices,
        { url: '/books' }
      )
      expect(response.data).toBe('books')
      expect(getSessionRequestCount()).toBe(count)
    })

    it('logs in and sends requests again once the session expired', async () => {
      const { admin, state, login } = await mountWithUsers()
      state.loggedIn = false
      const services = { adminContext: admin.context } as RequestServices
      const responses = await Promise.all([
        sendRequest(services, { url: '/books' }),
        sendRequest(services, { url: '/books' })
      ])
      expect(responses.map(({ data }) => data)).toEqual(['books', 'books'])
      expect(login).toHaveBeenCalledTimes(1)
    })

    it('sends requests refused after the login again', async () => {
      const { admin, state, login } = await mountWithUsers()
      state.loggedIn = false
      let answerSlow!: (value?: unknown) => void
      state.slow = new Promise(resolve => {
        answerSlow = resolve
      })
      const services = { adminContext: admin.context } as RequestServices
      const slow = sendRequest(services, { url: '/slow' })
      await sendRequest(services, { url: '/books' })
      answerSlow()
      expect((await slow).data).toBe('slow')
      expect(login).toHaveBeenCalledTimes(1)
    })

    it('throws refused requests once the login is cancelled', async () => {
      const { admin, state } = await mountWithUsers()
      state.loggedIn = false
      state.credentials = null
      await expect(
        sendRequest({ adminContext: admin.context } as RequestServices, {
          url: '/books'
        })
      ).rejects.toThrow('Unauthorized')
      expect(admin.context.user).toMatchObject({ username: 'reader' })
    })

    it('throws refused requests while the session lasts', async () => {
      const { admin, state, login } = await mountWithUsers()
      state.allowed = false
      await expect(
        sendRequest({ adminContext: admin.context } as RequestServices, {
          url: '/books'
        })
      ).rejects.toThrow('Unauthorized')
      expect(login).not.toHaveBeenCalled()
    })

    it('throws resent requests that are refused again', async () => {
      const { admin, state, login } = await mountWithUsers()
      state.loggedIn = false
      state.allowed = false
      await expect(
        sendRequest({ adminContext: admin.context } as RequestServices, {
          url: '/books'
        })
      ).rejects.toThrow('Unauthorized')
      expect(login).toHaveBeenCalledTimes(1)
    })

    it('fetches the own user again after patching it', async () => {
      const { admin, getSessionRequestCount } = await mountWithUsers()
      expect(admin.context.user!.username).toBe('reader')
      const count = getSessionRequestCount()
      await sendRequest(
        { adminContext: admin.context } as RequestServices,
        {
          method: 'patch',
          resource: { type: 'member', path: 'admins', id: '1' },
          data: { username: 'editor' }
        }
      )
      expect(getSessionRequestCount()).toBe(count + 1)
      expect(admin.context.user!.username).toBe('editor')
    })

    it(`doesn't fetch the user again after patching others`, async () => {
      const { admin, getSessionRequestCount } = await mountWithUsers()
      const count = getSessionRequestCount()
      await sendRequest(
        { adminContext: admin.context } as RequestServices,
        {
          method: 'patch',
          resource: { type: 'member', path: 'admins', id: '2' },
          data: { username: 'editor' }
        }
      )
      expect(getSessionRequestCount()).toBe(count)
      expect(admin.context.user!.username).toBe('reader')
    })

    it('names the user of the page in requests to the API', async () => {
      const { admin, request } = await mountWithUsers()
      const services = { adminContext: admin.context } as RequestServices
      const getHeaders = async (options: object) => {
        await sendRequest(services, { url: '/books', ...options })
        return request.mock.lastCall![0].headers
      }
      expect(await getHeaders({})).toEqual({ 'Dito-User': '1' })
      expect(await getHeaders({ headers: { 'X-Token': 'a' } })).toEqual({
        'X-Token': 'a',
        'Dito-User': '1'
      })
      expect(
        await getHeaders({ url: 'https://other.test/books' })
      ).toBeUndefined()
    })

    it(`doesn't check the user for internal requests`, async () => {
      const { admin, request, getSessionRequestCount } = await mountWithUsers()
      const count = getSessionRequestCount()
      await sendRequest(
        { adminContext: admin.context } as RequestServices,
        { url: '/books', internal: true }
      )
      expect(getSessionRequestCount()).toBe(count)
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({ url: '/books' })
      )
    })
  })
})
