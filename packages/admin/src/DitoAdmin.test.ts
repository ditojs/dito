import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import DitoAdmin from './DitoAdmin.ts'
import { mountAdmin } from './test/mount.ts'
import type { Fields, RequestMethod } from './schema/index.ts'

type DitoAdminOptions = NonNullable<ConstructorParameters<typeof DitoAdmin>[1]>

describe('DitoAdmin', () => {
  const createdAdmins: DitoAdmin[] = []

  afterEach(() => {
    for (const admin of createdAdmins.splice(0)) {
      admin.app.unmount()
      admin.app._container?.remove()
    }
    delete (window as Partial<Window>).dito
    vi.restoreAllMocks()
  })

  function createAdmin({ el, ...options }: Record<string, any> = {}) {
    let element = el
    if (!element) {
      element = document.createElement('div')
      document.body.appendChild(element)
    }
    const admin = new DitoAdmin(element, {
      views: {},
      api: {
        // Answer the session request without a user:
        request: vi.fn(async (): Promise<unknown> => ({
          data: { user: null }
        })) as RequestMethod
      },
      ...options
    })
    createdAdmins.push(admin)
    return admin
  }

  it('mounts into the element of a selector', () => {
    const element = document.createElement('div')
    element.id = 'library-admin'
    document.body.appendChild(element)
    const admin = createAdmin({ el: '#library-admin' })
    expect(admin.app._container).toBe(element)
    expect(admin.el).toBe(element)
    expect(element.classList.contains('dito-app')).toBe(true)
  })

  it('works without the `dito` object', () => {
    delete (window as Partial<Window>).dito
    const admin = createAdmin()
    expect(admin.api.locale).toBe('en-US')
    expect(admin.app._container.classList.contains('dito-app')).toBe(true)
  })

  it('uses the global `dito` object by default', () => {
    window.dito = {
      base: '/',
      api: { locale: 'de-CH' },
      settings: { rootClass: 'library' }
    }
    const admin = createAdmin()
    expect(admin.api.locale).toBe('de-CH')
    expect(
      admin.app._container.querySelector('.dito-root.library')
    ).not.toBe(null)
  })

  it('provides the settings of the `dito` object to its context', () => {
    window.dito = { base: '/', api: {}, settings: { rootClass: 'global' } }
    const settings = { rootClass: 'library', forceDragFallback: true }
    expect(createAdmin({ dito: { settings } }).context.settings).toBe(settings)
    expect(createAdmin({ dito: {} }).context.settings).toEqual({})
  })

  it('provides an object as the views until they are resolved', () => {
    const admin = createAdmin()
    expect(admin.context.views).toEqual({})
  })

  it('shows confirmations, prompts and alerts through its context', async () => {
    const { context, wrapper } = await mountAdmin({ views: {} })
    // Removed dialogs stay until their transitions end, so use the last one:
    const clickButton = async (promise: Promise<unknown>, selector: string) => {
      await flushPromises()
      const dialog = wrapper.findAll('.dito-dialog').at(-1)!
      await dialog.find(`.dito-dialog__buttons ${selector}`).trigger('click')
      return promise
    }
    const submit = '[type="submit"]'
    expect(await clickButton(context.confirm('Sell Dune?'), submit)).toBe(true)
    expect(
      await clickButton(context.prompt('Title:', { value: 'Dune' }), submit)
    ).toBe('Dune')
    expect(await clickButton(context.alert('Sold.'), 'button')).toBe(undefined)
  })

  // Mounts the admin with `fetch()` answering every request with a user:
  async function mountWithFetch(api: DitoAdminOptions['api']) {
    const fetch = vi.fn<typeof window.fetch>(
      async () =>
        new Response(JSON.stringify({ id: 1, username: 'ada' }), {
          headers: { 'Content-Type': 'application/json' }
        })
    )
    vi.stubGlobal('fetch', fetch)
    const element = document.createElement('div')
    document.body.appendChild(element)
    const admin = new DitoAdmin(element, {
      dito: { base: '/', settings: {} },
      api: { url: 'https://library.example/api/', ...api },
      views: {}
    })
    createdAdmins.push(admin)
    await vi.waitFor(() => {
      expect(element.querySelector('.dito-account')?.textContent).toBe('ada')
    })
    return fetch
  }

  it('requests the API with `fetch()` by default', async () => {
    const fetch = await mountWithFetch({})
    const [url, options] = fetch.mock.calls[1]
    expect(url).toBe('https://library.example/api/users/self')
    expect(options).toMatchObject({
      method: 'GET',
      headers: { 'Content-Type': 'application/json' }
    })
  })

  it('requests the actions of the users controller at `api.users`', async () => {
    const fetch = await mountWithFetch({ users: 'admins' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://library.example/api/admins/capabilities',
      'https://library.example/api/admins/self'
    ])
  })

  it('requests the actions at the root of the API without a path', async () => {
    const fetch = await mountWithFetch({ users: '' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://library.example/api/capabilities',
      'https://library.example/api/self'
    ])
  })

  it('warns about each unknown option', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    createAdmin({
      spinner: null,
      account: { settings: { type: 'form', fields: {} } },
      catalog: 'books',
      shelves: 3
    })
    expect(warn.mock.calls).toEqual([
      [`Unknown DitoAdmin option: 'catalog'.`],
      [`Unknown DitoAdmin option: 'shelves'.`]
    ])
  })

  describe('login.additionalFields', () => {
    const additionalFields: Fields = {
      remember: { type: 'checkbox', label: 'Stay logged in' }
    }

    // The admin asks for the credentials, since the session has no user:
    async function getLoginDialogLabels(login: DitoAdminOptions['login']) {
      const admin = createAdmin({ login })
      await vi.waitFor(() => {
        expect(admin.el.querySelector('.dito-dialog')).not.toBe(null)
      })
      return [...admin.el.querySelectorAll('.dito-dialog .dito-label')].map(
        label => label.textContent.trim()
      )
    }

    it('adds the fields to the login dialog', async () => {
      expect(await getLoginDialogLabels({ additionalFields })).toEqual([
        'Username',
        'Password',
        'Stay logged in'
      ])
    })
  })

  it('normalizes paths by default', () => {
    const { api } = createAdmin()
    expect(api.normalizePath('bookAuthors')).toBe('book-authors')
    expect(api.denormalizePath('book-authors')).toBe('bookAuthors')
  })

  it('keeps paths with `normalizePaths: false`', () => {
    const { api } = createAdmin({
      api: {
        normalizePaths: false,
        request: async () => ({ data: { user: null } })
      }
    })
    expect(api.normalizePath('bookAuthors')).toBe('bookAuthors')
    expect(api.denormalizePath('book-authors')).toBe('book-authors')
  })
})
