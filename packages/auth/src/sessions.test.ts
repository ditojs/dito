import bcrypt from 'bcryptjs'
import { Hono } from 'hono'
import { contextStorage } from 'hono/context-storage'
import { HttpError, createApi, defineController } from '@ditojs/server'
import {
  createSessions,
  getPasswordFingerprint,
  getSession
} from './sessions.ts'
import { defineUserActions } from './userActions.ts'
import type { UserSource } from './users.ts'
import {
  createCredentials,
  createSource,
  createStore,
  createUser,
  secrets,
  setup,
  signCookie,
  type TestStore,
  type TestUser
} from './test/helpers.ts'
import { createClient } from '../../server/src/test/client.ts'

let store: TestStore
let ada: TestUser
let bob: TestUser
let admins: ReturnType<typeof createSource>

beforeEach(async () => {
  store = createStore()
  ada = await createUser(1, 'ada', 'secret')
  bob = await createUser(2, 'bob', null)
  admins = createSource('Admin', [ada, bob])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const expiresIn = (offset: number) => new Date(Date.now() + offset)

const getSessionIds = () => [...store.sessions.keys()]

const getSessionValues = () =>
  [...store.sessions.values()].map(({ value }) => value)

describe('sessions', () => {
  it('stays ended for a request that loaded it before the logout', async () => {
    let release!: () => void
    const released = new Promise<void>(resolve => (release = resolve))
    let started!: () => void
    const isStarted = new Promise<void>(resolve => (started = resolve))
    const { api, sessions } = setup({ store, source: admins })
    const app = new Hono()
      .use(sessions.middleware)
      .post('/slow', async c => {
        const session = getSession(c)
        started()
        await released
        session.value.confirmedAccess = {
          user: 'Admin-1',
          expires: Date.now() + 1000
        }
        return c.text('done')
      })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const slow = createClient(app.fetch)
    slow.jar.set('admin.sess', client.jar.get('admin.sess')!)
    const pending = slow.post('/slow')
    await isStarted
    await client.post('/admins/logout')
    expect(getSessionIds()).toEqual([])
    release()
    const { cookies } = await pending
    expect(getSessionIds()).toEqual([])
    expect(cookies).toEqual([])
  })

  it('reads a stored session', async () => {
    const { api } = setup({ store, source: admins })
    const id = '0b7d4d4e-3f71-4c3e-9c2a-1a2b3c4d5e6f'
    store.sessions.set(id, {
      value: {
        passport: {
          user: 'Admin-1',
          passwordFingerprint: getPasswordFingerprint(ada.hash)
        },
        confirmedAccess: { user: 'Admin-1', expires: Date.now() - 1000 }
      },
      expiresAt: expiresIn(60_000)
    })
    const client = createClient(api.fetch)
    client.jar.set(
      'admin.sess',
      await signCookie('admin.sess', id, secrets[0]!)
    )
    const { data, cookies } = await client.get('/admins/self')
    expect(data).toEqual({
      id: 1,
      username: 'ada',
      roles: ['admin'],
      lastLogin: null
    })
    // Reading doesn't write the session.
    expect(cookies).toEqual([])
  })

  it('ignores unknown and wrongly signed sessions', async () => {
    const { api } = setup({ store, source: admins })
    const passport = {
      user: 'Admin-1',
      passwordFingerprint: getPasswordFingerprint(ada.hash)
    }
    store.sessions.set('valid', {
      value: { passport },
      expiresAt: expiresIn(60_000)
    })
    const isAuthenticated = async (id: string, secret = secrets[0]!) => {
      const client = createClient(api.fetch)
      client.jar.set('admin.sess', await signCookie('admin.sess', id, secret))
      return (await client.get('/admins/self')).data !== undefined
    }
    expect(await isAuthenticated('valid')).toBe(true)
    expect(await isAuthenticated('unknown')).toBe(false)
    expect(await isAuthenticated('valid', 'other secret')).toBe(false)
    // A session from before password fingerprints:
    store.sessions.set('valid', {
      value: { passport: { user: 'Admin-1' } as any },
      expiresAt: expiresIn(60_000)
    })
    expect(await isAuthenticated('valid')).toBe(false)
  })

  it('logs in with a password and regenerates the session id', async () => {
    const { api } = setup({ store, source: admins })
    const client = createClient(api.fetch)
    // A session from before the login, as an attacker might plant it:
    client.jar.set(
      'admin.sess',
      await signCookie('admin.sess', 'planted', secrets[0]!)
    )
    store.sessions.set('planted', {
      value: { cart: 1 },
      expiresAt: expiresIn(60_000)
    })
    const response = await client.post('/admins/login', {
      username: 'ada',
      password: 'secret'
    })
    expect(response.status).toBe(200)
    expect(response.data).toEqual({
      user: {
        id: 1,
        username: 'ada',
        roles: ['admin'],
        lastLogin: expect.any(String)
      }
    })
    const [id] = getSessionIds()
    expect(id).toMatch(/^[\da-f-]{36}$/)
    expect(client.jar.get('admin.sess')).toMatch(new RegExp(`^${id}\\.`))
    expect(response.cookies).toEqual([
      expect.stringMatching(
        /; Path=\/; Expires=.+; HttpOnly; Secure; SameSite=Lax$/
      )
    ])
    const { value, expiresAt } = store.sessions.get(id)!
    expect(value).toEqual({
      cart: 1,
      passport: {
        user: 'Admin-1',
        passwordFingerprint: getPasswordFingerprint(ada.hash)
      },
      confirmedAccess: { user: 'Admin-1', expires: expect.any(Number) }
    })
    expect(expiresAt!.getTime()).toBeGreaterThan(
      Date.now() + 86_400_000 - 10_000
    )
    expect(ada.lastLogin).toBeInstanceOf(Date)
    expect((await client.get('/admins/self')).data.id).toBe(1)
  })

  it('keeps its actions open in controllers with their own settings', async () => {
    const { api } = setup({
      store,
      source: admins,
      controllers: [
        {
          path: 'staff',
          authorize: 'owner',
          mixins: [
            defineUserActions({
              source: admins,
              credentials: createCredentials(store, admins),
              secrets
            })
          ]
        }
      ]
    })
    const client = createClient(api.fetch)
    const response = await client.post('/staff/login', {
      username: 'ada',
      password: 'secret'
    })
    expect(response.status).toBe(200)
  })

  it('answers wrong logins', async () => {
    const { api } = setup({ store, source: admins })
    const client = createClient(api.fetch)
    expect(
      await client.post('/admins/login', { username: 'ada', password: 'x' })
    ).toMatchObject({
      status: 401,
      data: { message: 'Password or username is incorrect' }
    })
    expect(
      await client.post('/admins/login', { username: 'ada' })
    ).toMatchObject(
      { status: 400, data: { message: 'Missing credentials' } }
    )
    // Passwords that aren't strings are compared like those of unknown
    // users, without reading the user:
    const findByUsername = vi.spyOn(admins, 'findByUsername')
    expect(
      (await client.post('/admins/login', { username: 'ada', password: 1 }))
        .status
    ).toBe(401)
    expect(findByUsername).not.toHaveBeenCalled()
    // Users without a password can't log in:
    expect(
      (await client.post('/admins/login', { username: 'bob', password: '' }))
        .status
    ).toBe(400)
    expect(
      (await client.post('/admins/login', { username: 'bob', password: 'x' }))
        .status
    ).toBe(401)
    expect(
      (await client.post('/admins/login', { username: ['ada'], password: 'x' }))
        .status
    ).toBe(401)
    expect(getSessionIds()).toEqual([])
  })

  it('compares unknown users against a dummy hash', async () => {
    const { api } = setup({ store, source: admins })
    const compare = vi.spyOn(bcrypt, 'compare')
    const client = createClient(api.fetch)
    const response = await client.post('/admins/login', {
      username: 'nobody',
      password: 'secret'
    })
    expect(response.status).toBe(401)
    expect(response.data.message).toBe('Password or username is incorrect')
    expect(compare).toHaveBeenCalledTimes(1)
    for (const [password, hash] of compare.mock.calls) {
      expect(password).toBe('secret')
      expect(hash).toMatch(/^\$2b\$10\$/)
    }
  })

  it('leaves no user in the session when the login fails later', async () => {
    const { api } = setup({
      store,
      source: admins,
      afterLogin: () => {
        throw new HttpError(503)
      }
    })
    const client = createClient(api.fetch)
    const response = await client.post('/admins/login', {
      username: 'ada',
      password: 'secret'
    })
    expect(response.status).toBe(503)
    expect((await client.get('/admins/self')).data).toBe(undefined)
    expect(getSessionIds()).toEqual([])
  })

  it('logs out and clears the session', async () => {
    const { api } = setup({ store, source: admins })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    expect((await client.post('/admins/logout')).status).toBe(204)
    expect(client.jar.size).toBe(0)
    expect(getSessionIds()).toEqual([])
    expect((await client.post('/admins/logout')).status).toBe(204)
    expect((await client.get('/admins/self')).data).toBe(undefined)
  })

  it('keeps anonymous sessions on logout', async () => {
    const { api } = setup({ store, source: admins })
    const id = '0b7d4d4e-3f71-4c3e-9c2a-1a2b3c4d5e6f'
    store.sessions.set(id, {
      value: { cart: ['book'] },
      expiresAt: expiresIn(60_000)
    })
    const client = createClient(api.fetch)
    client.jar.set(
      'admin.sess',
      await signCookie('admin.sess', id, secrets[0]!)
    )
    const { status, cookies } = await client.post('/admins/logout')
    expect(status).toBe(204)
    expect(cookies).toEqual([])
    expect(client.jar.size).toBe(1)
    expect(getSessionValues()).toEqual([{ cart: ['book'] }])
  })

  it('ends other sessions when the password changes', async () => {
    const { api } = setup({ store, source: admins })
    const first = createClient(api.fetch)
    const second = createClient(api.fetch)
    for (const client of [first, second]) {
      await client.post('/admins/login', {
        username: 'ada',
        password: 'secret'
      })
    }
    expect(
      (await first.post('/admins/password', { password: 'new secret' })).status
    ).toBe(204)
    expect((await first.get('/admins/self')).data).not.toBe(undefined)
    expect((await second.get('/admins/self')).data).toBe(undefined)
    expect(
      (
        await second.post('/admins/login', {
          username: 'ada',
          password: 'new secret'
        })
      ).status
    ).toBe(200)
  })

  it('saved sessions sign with the first secret', async () => {
    const { api } = setup({
      store,
      source: admins,
      secrets: [...secrets, 'older secret']
    })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const [id] = getSessionIds()
    expect(client.jar.get('admin.sess')).toBe(
      await signCookie('admin.sess', id, secrets[0]!)
    )
  })

  it('takes durations as `expiresAfter`, also of confirmed access', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { api } = setup({
      store,
      source: admins,
      expiresAfter: '1h',
      confirmedAccess: { expiresAfter: '1m' }
    })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const [{ value, expiresAt }] = [...store.sessions.values()]
    expect(expiresAt!.getTime()).toBe(Date.now() + 60 * 60 * 1000)
    expect(value.confirmedAccess!.expires).toBe(Date.now() + 60 * 1000)
  })

  it('throws for invalid durations', () => {
    expect(() =>
      setup({ store, source: admins, expiresAfter: 'long' })
    ).toThrow(
      `Invalid duration: 'long'`
    )
    expect(() =>
      setup({
        store,
        source: admins,
        confirmedAccess: { expiresAfter: 'soon' }
      })
    ).toThrow(
      `Invalid duration: 'soon'`
    )
  })

  it('needs its middleware', async () => {
    const onError = vi.fn()
    const api = createApi({
      onError,
      controllers: [
        {
          path: 'admins',
          mixins: [
            defineUserActions({
              source: admins,
              credentials: createCredentials(store, admins),
              secrets
            })
          ]
        }
      ]
    })
    expect((await createClient(api.fetch).get('/admins/self')).status).toBe(500)
    expect(onError.mock.calls[0][0].error.message).toBe(
      'Unable to use sessions without their middleware.'
    )
  })

  it('needs secrets', () => {
    expect(() => setup({ store, source: admins, secrets: [] })).toThrow(
      'Unable to sign cookies without secrets.'
    )
    for (const secret of ['', undefined as any]) {
      expect(() =>
        setup({ store, source: admins, secrets: [...secrets, secret] })
      ).toThrow('Unable to sign cookies with empty or missing secrets.')
    }
  })

  it('confirms the access, and asks for it after it expired', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { api } = setup({
      store,
      source: admins,
      confirmedAccess: { expiresAfter: 60_000 }
    })
    const client = createClient(api.fetch)
    const body = { password: 'new secret' }
    expect(await client.post('/admins/password', body)).toMatchObject({
      status: 401,
      data: { message: 'Unauthorized Access' }
    })
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    vi.advanceTimersByTime(61_000)
    const response = await client.post('/admins/password', body)
    expect(response).toMatchObject({
      status: 403,
      data: {
        status: 403,
        message: 'Confirmation required',
        confirmationRequired: true
      }
    })
    expect(
      await client.post('/admins/confirm-access', { password: 'wrong' })
    ).toMatchObject({ status: 401, data: { message: 'Password is incorrect' } })
    expect(
      await client.post('/admins/confirm-access', { password: 'secret' })
    ).toMatchObject({ status: 204, data: undefined })
    expect((await client.post('/admins/password', body)).status).toBe(204)
  })

  it('needs new passwords', async () => {
    const { api } = setup({ store, source: admins })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const getErrors = async (password: unknown) =>
      (await client.post('/admins/password', { password })).data.errors
    expect(await getErrors('')).toEqual({
      password: [
        { message: 'The password is required.', keyword: 'too_small' }
      ]
    })
    expect(await getErrors(undefined)).toEqual({
      password: [
        { message: 'The password is required.', keyword: 'invalid_type' }
      ]
    })
  })

  it('serves self', async () => {
    const { api } = setup({ store, source: admins })
    const client = createClient(api.fetch)
    expect((await client.get('/admins/self')).status).toBe(204)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    expect((await client.get('/admins/self')).data).toEqual({
      id: 1,
      username: 'ada',
      roles: ['admin'],
      lastLogin: expect.any(String)
    })
  })

  it('reads password hashes via getHash() for custom hash columns', async () => {
    const customUser = {
      id: 42,
      email: 'zoe@example.com',
      passwordHash: await bcrypt.hash('open sesame', 4),
      signedInAt: null as Date | null
    }
    const customSource: UserSource<any> = {
      name: 'Member',
      findById: async id => (id === '42' ? customUser : null),
      findByUsername: async username =>
        username === customUser.email ? customUser : null,
      getUsername: user => user.email,
      getHash: user => user.passwordHash,
      getLastLogin: user => user.signedInAt,
      verifyPassword: async (user, password) => (
        typeof password === 'string' &&
        Boolean(user.passwordHash) &&
        bcrypt.compare(password, user.passwordHash)
      ),
      setPassword: async (user, password) => {
        user.passwordHash = await bcrypt.hash(password, 4)
      },
      setLastLogin: async (user, lastLogin) => {
        user.signedInAt = lastLogin
      }
    }
    const { api } = setup({ store, source: customSource as any })
    const client1 = createClient(api.fetch)
    const client2 = createClient(api.fetch)
    expect(
      (
        await client1.post('/admins/login', {
          username: 'zoe@example.com',
          password: 'open sesame'
        })
      ).status
    ).toBe(200)
    expect(
      (
        await client2.post('/admins/login', {
          username: 'zoe@example.com',
          password: 'open sesame'
        })
      ).status
    ).toBe(200)
    expect(customUser.signedInAt).toBeInstanceOf(Date)
    // Changing password refreshes client1's fingerprint and logs out client2:
    expect(
      (await client1.post('/admins/password', { password: 'new secret' }))
        .status
    ).toBe(204)
    expect((await client1.get('/admins/self')).status).toBe(200)
    expect((await client2.get('/admins/self')).status).toBe(204)
  })

  it('falls back to user.hash when a custom UserSource omits getHash()', async () => {
    const minimalUser = {
      id: 99,
      username: 'min',
      hash: await bcrypt.hash('open sesame', 4),
      lastLogin: null as Date | null
    }
    const minimalSource: UserSource<typeof minimalUser> = {
      name: 'Minimal',
      findById: async id => (id === '99' ? minimalUser : null),
      findByUsername: async username =>
        username === minimalUser.username ? minimalUser : null,
      getUsername: user => user.username,
      verifyPassword: async (user, password) => (
        typeof password === 'string' &&
        Boolean(user.hash) &&
        bcrypt.compare(password, user.hash)
      ),
      setPassword: async (user, password) => {
        user.hash = await bcrypt.hash(password, 4)
      },
      setLastLogin: async (user, lastLogin) => {
        user.lastLogin = lastLogin
      }
    }
    const { api } = setup({ store, source: minimalSource as any })
    const client1 = createClient(api.fetch)
    const client2 = createClient(api.fetch)
    expect(
      (
        await client1.post('/admins/login', {
          username: 'min',
          password: 'open sesame'
        })
      ).status
    ).toBe(200)
    expect(
      (
        await client2.post('/admins/login', {
          username: 'min',
          password: 'open sesame'
        })
      ).status
    ).toBe(200)
    expect(
      (await client1.post('/admins/password', { password: 'new secret' }))
        .status
    ).toBe(204)
    expect((await client1.get('/admins/self')).status).toBe(200)
    expect((await client2.get('/admins/self')).status).toBe(204)
  })

  it.for([
    { passkeys: false, totp: false, passwordReset: false },
    { passkeys: true, totp: false, passwordReset: false },
    { passkeys: false, totp: true, passwordReset: false },
    { passkeys: false, totp: false, passwordReset: true },
    { passkeys: true, totp: true, passwordReset: true }
  ])(
    'serves the capabilities without a login, with passkeys: $passkeys, ' +
    'TOTP: $totp, password reset: $passwordReset',
    async ({ passkeys, totp, passwordReset }) => {
      const { api } = setup({
        store,
        source: admins,
        name: 'Dito',
        passkeys,
        totp: totp ? { secret: 'a long secret' } : undefined,
        passwordReset: passwordReset
          ? {
              confirmUrl: 'https://example.com/#password-reset={token}',
              send: () => {}
            }
          : undefined
      })
      const client = createClient(api.fetch)
      expect((await client.get('/admins/capabilities')).data).toEqual({
        hasPasskeys: passkeys,
        hasTotp: totp,
        hasPasswordChange: true,
        hasPasswordReset: passwordReset
      })
    }
  )

  it('keeps the users of other sources out', async () => {
    const carl = await createUser(1, 'carl', 'secret', [])
    const customers = createSource('Customer', [carl])
    const admin = setup({ store, source: admins })
    const client = createClient(admin.api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    // The same cookie and store, routed for customers:
    const customer = setup({ store, source: customers })
    const other = createClient(customer.api.fetch)
    for (const [key, value] of client.jar) other.jar.set(key, value)
    expect((await other.get('/admins/self')).data).toBe(undefined)
    expect(
      (await other.post('/admins/password', { password: 'new secret' })).status
    ).toBe(
      401
    )
    // The session of the admin stays:
    expect((await client.get('/admins/self')).data).not.toBe(undefined)
  })

  it('saves the session and sets its cookie on errors', async () => {
    const { sessions } = setup({ store, source: admins })
    const app = new Hono()
      .use(sessions.middleware)
      .get('/visit', c => {
        getSession(c).value.visits = 1
        return c.json(getSession(c).value)
      })
      .route(
        '/',
        createApi({
          controllers: [
            defineController({
              path: 'fail',
              authorize: true,
              actions: {
                post: context => {
                  getSession(context).value.failures = 1
                  throw new HttpError(400)
                }
              }
            })
          ]
        })
      )
    const client = createClient(app.fetch)
    expect((await client.get('/visit')).data).toEqual({ visits: 1 })
    // The changed session is saved, and its cookie sent again with the new
    // expiry, as on success.
    const response = await client.post('/fail')
    expect(response.status).toBe(400)
    expect(response.cookies).toHaveLength(1)
    const other = createClient(app.fetch)
    const failed = await other.post('/fail')
    expect(failed.status).toBe(400)
    expect(failed.cookies).toHaveLength(1)
    expect(getSessionValues()).toMatchObject([
      { visits: 1, failures: 1 },
      { failures: 1 }
    ])
  })

  it('restores the session after the middleware of other users', async () => {
    const { sessions: memberSessions } = setup({
      store,
      source: createSource('Member', [bob]),
      cookieName: 'member.sess'
    })
    let restored: unknown
    const { api } = setup({
      store,
      source: admins,
      controllers: [
        defineController({
          path: 'members',
          authorize: true,
          actions: {
            'post impersonate': {
              middleware: [
                async (c, next) => {
                  const session = getSession(c)
                  session.value.impersonating = true
                  await next()
                  restored = c.var.session === session
                },
                memberSessions.middleware
              ],
              handler: context => {
                getSession(context).login(bob)
              }
            }
          }
        })
      ]
    })
    const client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await client.post('/members/impersonate')
    expect(restored).toBe(true)
    expect(client.jar.has('member.sess')).toBe(true)
    expect(getSessionValues()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          passport: expect.objectContaining({ user: 'Admin-1' }),
          impersonating: true
        }),
        expect.objectContaining({
          passport: expect.objectContaining({ user: 'Member-2' })
        })
      ])
    )
  })

  it('reads signed cookies of all secrets', async () => {
    const { sessions } = setup({
      store,
      source: admins,
      secrets: ['new', 'old']
    })
    const app = new Hono()
      .use(contextStorage())
      .get('/', async c => c.json(await sessions.readSignedCookie('flag')))
    const read = async (cookie?: string) =>
      (
        await app.fetch(
          new Request('https://example.com', {
            headers: cookie ? { Cookie: `flag=${cookie}` } : {}
          })
        )
      ).json()
    expect(await read(await signCookie('flag', 'true', 'old'))).toBe('true')
    expect(await read(await signCookie('flag', 'true', 'new'))).toBe('true')
    expect(await read(await signCookie('flag', 'true', 'other'))).toBe(null)
    expect(await read('true')).toBe(null)
    expect(await read()).toBe(null)
  })

  it('rejects values that were signed for another cookie name', async () => {
    const { api, sessions } = setup({ store, source: admins })
    store.sessions.set('valid', {
      value: {
        passport: {
          user: 'Admin-1',
          passwordFingerprint: getPasswordFingerprint(ada.hash)
        }
      },
      expiresAt: expiresIn(60_000)
    })
    const app = new Hono()
      .use(contextStorage())
      .post('/', async c => {
        await sessions.setSignedCookie('admin.sess', 'valid')
        await sessions.setSignedCookie('other', 'true')
        return c.text('set')
      })
      .get('/', async c => c.json(await sessions.readSignedCookie('flag')))
    const signer = createClient(app.fetch)
    await signer.post('/')

    // The session cookie, signed for the cookie `other`:
    const client = createClient(api.fetch)
    client.jar.set('admin.sess', signer.jar.get('admin.sess')!)
    expect((await client.get('/admins/self')).data).toBeDefined()
    client.jar.set('admin.sess', signer.jar.get('other')!)
    expect((await client.get('/admins/self')).data).toBeUndefined()

    // An app's cookie, signed for another name:
    const reader = createClient(app.fetch)
    reader.jar.set('flag', signer.jar.get('other')!)
    expect((await reader.get('/')).data).toBe(null)
  })

  it('sets signed cookies that `readSignedCookie()` reads', async () => {
    const { sessions } = setup({
      store,
      source: admins,
      secrets: ['new', 'old']
    })
    const app = new Hono()
      .use(contextStorage())
      .post('/', async c => {
        await sessions.setSignedCookie('flag', 'true', { maxAge: 60 })
        return c.text('set')
      })
      .get('/', async c => c.json(await sessions.readSignedCookie('flag')))
      .delete('/', async c => {
        sessions.deleteSignedCookie('flag')
        return c.text('deleted')
      })
    const client = createClient(app.fetch)
    const { cookies } = await client.post('/')
    expect(cookies[0]).toContain('Max-Age=60')
    expect(cookies[0]).toContain('Secure')
    expect((await client.get('/')).data).toBe('true')
    await client.delete('/')
    expect((await client.get('/')).data).toBe(null)
    const plain = await app.request('http://example.com/', { method: 'POST' })
    expect(plain.headers.get('Set-Cookie')).not.toContain('Secure')
  })

  it.each([
    [true, 'http://example.com/'],
    [false, 'https://example.com/']
  ])('sets cookies with `secure: %s` whatever the URL', async (secure, url) => {
    const sessions = createSessions({
      store,
      secrets,
      expiresAfter: '1h',
      source: admins,
      secure
    })
    const app = new Hono()
      .use(contextStorage())
      .use(sessions.middleware)
      .post('/', async c => {
        getSession(c).value.visits = 1
        await sessions.setSignedCookie('flag', 'true')
        return c.text('set')
      })
      .delete('/', async c => {
        getSession(c).logout()
        sessions.deleteSignedCookie('flag')
        return c.text('deleted')
      })
    for (const method of ['POST', 'DELETE']) {
      const response = await app.request(url, { method })
      const cookies = response.headers.getSetCookie()
      expect(cookies).toHaveLength(2)
      for (const cookie of cookies) {
        expect(cookie.includes('Secure')).toBe(secure)
      }
    }
  })

  it('ends signed cookies with the lifetime of the session', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1) })
    const { sessions } = setup({ store, source: admins, expiresAfter: '1h' })
    const app = new Hono().use(contextStorage()).post('/', async c => {
      await sessions.setSignedCookie('flag', 'true')
      return c.text('set')
    })
    const response = await app.request('/', { method: 'POST' })
    expect(response.headers.get('Set-Cookie')).toContain(
      'Expires=Thu, 01 Jan 2026 01:00:00 GMT'
    )
    vi.useRealTimers()
  })

  it('rolls back newly granted login and confirmedAccess on errors', async () => {
    const { api } = setup({
      store,
      source: admins,
      controllers: [
        defineController({
          path: 'custom',
          authorize: true,
          actions: {
            'post login-fail': context => {
              const session = getSession(context)
              session.login(ada)
              session.confirmAccess(ada, 60_000)
              throw new HttpError(500)
            }
          }
        })
      ]
    })
    const client = createClient(api.fetch)
    expect((await client.post('/custom/login-fail')).status).toBe(500)
    expect((await client.get('/admins/self')).data).toBe(undefined)
  })

  it('enforces minPasswordLength on password actions and never at login', async () => {
    const { api } = setup({ store, source: admins, minPasswordLength: 10 })
    const client = createClient(api.fetch)
    // Existing 6-char password still logs in cleanly:
    expect(
      (
        await client.post('/admins/login', {
          username: 'ada',
          password: 'secret'
        })
      ).status
    ).toBe(200)
    // Password change rejects < 10 chars and accepts >= 10 chars:
    expect(
      await client.post('/admins/password', { password: 'nine99999' })
    ).toMatchObject({
      status: 400,
      data: {
        errors: {
          password: [
            {
              message: 'must be at least 10 characters long',
              keyword: 'too_small'
            }
          ]
        }
      }
    })
    expect(
      (await client.post('/admins/password', { password: 'ten1234567' })).status
    ).toBe(204)
  })
})
