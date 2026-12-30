import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { enterValue, mountForm, type RequestOptions } from '../test/mount.ts'
import type { Data } from './types.ts'

describe('Session', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const ada = { id: 1, username: 'ada' }
  const grace = { id: 2, username: 'grace' }
  const views = { fields: { title: { type: 'text' } } } as const

  // Mounts the form of a book with an unsaved title, for `ada`.
  // `server.user` is the user of the session on the server, which refuses
  // patches of other users' pages. Page loads are only recorded, as tests
  // can't leave the page:
  async function mountEditedForm() {
    const server = {
      user: ada as typeof ada | null,
      login: ada,
      patched: [] as unknown[],
      patchDelay: null as Promise<void> | null
    }
    const answer = async ({
      method = 'get',
      url,
      data,
      headers
    }: RequestOptions) => {
      const name = `${method} ${url}`
      if (name === 'get /admins/self') return { data: server.user }
      if (name === 'post /admins/login') {
        server.user = server.login
        return { data: { user: server.user } }
      }
      if (name === 'post /admins/logout') {
        server.user = null
        return { data: null }
      }
      if (name === 'get /admins/capabilities') return { data: {} }
      if (name === 'patch /items/1') {
        if (`${server.user?.id}` !== headers?.['Dito-User']) {
          throw Object.assign(new Error('Unauthorized'), {
            response: { status: 401 }
          })
        }
        await server.patchDelay
        server.patched.push((data as Data).title)
        return { data: { id: 1, ...(data as Data) } }
      }
      return { data: null }
    }
    const mounted = await mountForm({
      schema: views,
      data: { title: 'Dune' },
      api: { users: 'admins' },
      request: answer
    })
    const { admin, wrapper, settle } = mounted
    const load = vi.spyOn(location, 'replace').mockImplementation(() => {})
    await enterValue(wrapper.find('input[name="title"]'), 'Emma')
    await settle()

    const getDialog = () =>
      wrapper.findAll('.dito-dialog:not(.dito-dialog-leave-active)').at(-1)
    const click = async (text: string) => {
      const button = await vi.waitFor(() => {
        const button = getDialog()
          ?.findAll('button')
          // Icon buttons only have a title:
          .find(
            button => [button.text(), button.attributes('title')].includes(text)
          )
        expect(button).toBeDefined()
        return button!
      })
      await button.trigger('click')
      await wait()
    }
    return {
      admin,
      wrapper,
      server,
      load,
      getDialog,
      click,
      save: async () => {
        await wrapper
          .find('.dito-buttons--main button[type="submit"]')
          .trigger('click')
        await wait()
      },
      logIn: async () => {
        const dialog = getDialog()!
        await enterValue(dialog.find('input[name="username"]'), 'x')
        await enterValue(dialog.find('input[name="password"]'), 'x')
        await click('Sign In')
      },
      getTitle: () =>
        wrapper.find<HTMLInputElement>('input[name="title"]').element.value
    }
  }

  const wait = async () => {
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 20))
    await flushPromises()
  }

  const isUnloadPrevented = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  describe('once the session expired', () => {
    it('keeps the form while it asks to log in', async () => {
      const { admin, wrapper, server, save, getDialog, getTitle } =
        await mountEditedForm()
      server.user = null
      await save()
      expect(getDialog()!.find('input[name="password"]').exists()).toBe(true)
      expect(admin.context.user).toMatchObject(ada)
      expect(admin.router.currentRoute.value.path).toBe('/items/1')
      expect(getTitle()).toBe('Emma')
      expect(wrapper.find('.dito-trail__text--dirty').exists()).toBe(true)
    })

    it('saves once the same user logged in', async () => {
      const { server, load, save, logIn } = await mountEditedForm()
      server.user = null
      await save()
      await logIn()
      expect(server.patched).toEqual(['Emma'])
      expect(load).not.toHaveBeenCalled()
    })

    it('keeps the form when the login is cancelled', async () => {
      const { admin, server, load, save, click, logIn, getTitle } =
        await mountEditedForm()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      server.user = null
      await save()
      await click('Cancel')
      expect(admin.context.user).toMatchObject(ada)
      expect(getTitle()).toBe('Emma')
      expect(server.patched).toEqual([])
      // Saving again asks again:
      await save()
      await logIn()
      expect(server.patched).toEqual(['Emma'])
      expect(load).not.toHaveBeenCalled()
    })

    it('loads the start page when another user logs in', async () => {
      const { admin, server, load, save, logIn } = await mountEditedForm()
      const notify = vi.spyOn(admin.context, 'notify')
      server.user = null
      server.login = grace
      await save()
      await logIn()
      expect(load).toHaveBeenCalledExactlyOnceWith('/')
      expect(admin.context.user).toMatchObject(ada)
      expect(server.patched).toEqual([])
      expect(notify).not.toHaveBeenCalled()
      expect(isUnloadPrevented()).toBe(false)
    })
  })

  it('loads the start page once another tab logged in another user', async () => {
    const { server, load, save, click, getDialog } = await mountEditedForm()
    server.user = grace
    await save()
    expect(getDialog()!.text()).toContain(
      'Another user is logged in. Unsaved changes were not saved.'
    )
    expect(load).not.toHaveBeenCalled()
    await click('OK')
    expect(load).toHaveBeenCalledExactlyOnceWith('/')
    expect(server.patched).toEqual([])
  })

  describe('logout()', () => {
    it('asks about unsaved changes, and keeps them when cancelled', async () => {
      const { admin, server, load, click, getTitle } = await mountEditedForm()
      const result = admin.context.session.logout()
      await wait()
      await click('Cancel')
      expect(await result).toBe(false)
      expect(server.user).toBe(ada)
      expect(load).not.toHaveBeenCalled()
      expect(getTitle()).toBe('Emma')
      expect(isUnloadPrevented()).toBe(true)
    })

    it('loads the start page once the changes are discarded', async () => {
      const { admin, server, load, click } = await mountEditedForm()
      const result = admin.context.session.logout()
      await wait()
      await click('Discard')
      expect(await result).toBe(true)
      expect(server.user).toBe(null)
      expect(load).toHaveBeenCalledExactlyOnceWith('/')
      expect(isUnloadPrevented()).toBe(false)
    })

    it('reloads the page when the browser restores it', async () => {
      const { admin, click } = await mountEditedForm()
      const reload = vi.spyOn(location, 'reload').mockImplementation(() => {})
      const restore = () =>
        window.dispatchEvent(
          Object.assign(new Event('pageshow'), { persisted: true })
        )
      restore()
      expect(reload).not.toHaveBeenCalled()
      const result = admin.context.session.logout()
      await click('Discard')
      await result
      restore()
      expect(reload).toHaveBeenCalledOnce()
    })

    it('waits for running saves instead of asking', async () => {
      const { admin, server, load, save, getDialog } = await mountEditedForm()
      const { promise, resolve } = Promise.withResolvers<void>()
      server.patchDelay = promise
      await save()
      const result = admin.context.session.logout()
      await wait()
      expect(getDialog()).toBeUndefined()
      expect(load).not.toHaveBeenCalled()
      resolve()
      expect(await result).toBe(true)
      expect(server.patched).toEqual(['Emma'])
      expect(load).toHaveBeenCalledExactlyOnceWith('/')
    })
  })
})
