import type { Mock } from 'vitest'
import { Context } from 'hono'
import { createRequestContext } from '@ditojs/server/internal'
import { createPasswordReset } from './passwordReset.ts'
import type { UserSource } from './users.ts'
import {
  createSource,
  createStore,
  createUser,
  secrets,
  setup,
  type TestStore,
  type TestUser
} from './test/helpers.ts'
import { createClient } from '../../server/src/test/client.ts'

let store: TestStore
let ada: TestUser
let customers: ReturnType<typeof createSource>
let send: Mock<(context: { user: unknown; url: string }) => unknown>
let onError: Mock<(context: { error: unknown }) => void>
let client: ReturnType<typeof createClient>
let other: ReturnType<typeof createClient>

const createContext = () =>
  createRequestContext(new Context(new Request('https://example.com/')))

const getToken = () => {
  const url: string = send.mock.calls.at(-1)![0].url
  return url.slice(url.indexOf('#password-reset=') + 16)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  store = createStore()
  ada = await createUser(1, 'ada@example.com', 'secret', [])
  customers = createSource('Customer', [ada])
  send = vi.fn()
  onError = vi.fn()
  const { api } = setup({
    store,
    cookieName: 'customer.sess',
    source: customers,
    passwordReset: {
      confirmUrl: 'https://example.com/admin/#password-reset={token}',
      send,
      onError
    }
  })
  client = createClient(api.fetch)
  other = createClient(api.fetch)
})

afterEach(() => {
  vi.useRealTimers()
})

const request = (username: unknown) =>
  client.post('/admins/password-reset', { username })

describe('passwordReset()', () => {
  it('needs a placeholder for the token', () => {
    expect(() =>
      createPasswordReset({
        secrets,
        source: customers,
        confirmUrl: 'https://example.com',
        send
      })
    ).toThrow(`'confirmUrl' needs '{token}'`)
  })

  it('answers the same for unknown accounts', async () => {
    expect(await request('ada@example.com')).toEqual(
      await request('nobody@example.com')
    )
    expect((await request('nobody@example.com')).status).toBe(204)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0].user).toBe(ada)
    expect(await request(undefined)).toMatchObject({
      status: 400,
      data: {
        errors: { username: [{ message: 'The username is required.' }] }
      }
    })
    expect((await request('')).data.errors).toEqual({
      username: [
        { message: 'The username is required.', keyword: 'too_small' }
      ]
    })
  })

  it('reports failures to send without changing the answer', async () => {
    const error = new Error('No mail server')
    send.mockRejectedValueOnce(error)
    expect((await request('ada@example.com')).status).toBe(204)
    await vi.waitFor(() => expect(onError).toHaveBeenCalled())
    expect(onError.mock.calls[0]![0].error).toBe(error)
  })

  it('reports them to `onError` of the API by default', async () => {
    const { api } = setup({
      store,
      source: customers,
      passwordReset: { confirmUrl: 'https://example.com/#{token}', send }
    })
    const error = new Error('No mail server')
    send.mockRejectedValueOnce(error)
    // Keep the log of the default `onError` out of the output:
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await createClient(api.fetch).post('/admins/password-reset', {
      username: 'ada@example.com'
    })
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(error))
    log.mockRestore()
  })

  it('sends one link per minute and user', async () => {
    await request('ada@example.com')
    vi.advanceTimersByTime(59_000)
    expect((await request('ada@example.com')).status).toBe(204)
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    await request('ada@example.com')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sets the password with a valid token, once', async () => {
    expect(
      (
        await other.post('/admins/login', {
          username: 'ada@example.com',
          password: 'secret'
        })
      ).status
    ).toBe(200)
    await request('ada@example.com')
    const token = getToken()
    expect(token).toMatch(/^[\w-]+\.[\da-z]+\.[\w-]+$/)
    expect(
      await client.post('/admins/password-reset-confirm', {
        token,
        password: ''
      })
    ).toMatchObject({
      status: 400,
      data: { errors: { password: [{ keyword: 'too_small' }] } }
    })
    expect(
      await client.post('/admins/password-reset-confirm', {
        token,
        password: 'new secret'
      })
    ).toMatchObject({ status: 204, data: undefined })
    // The other session and the link end with the new hash:
    expect((await other.get('/admins/self')).data).toBe(undefined)
    expect(
      await client.post('/admins/password-reset-confirm', {
        token,
        password: 'other secret'
      })
    ).toMatchObject({
      status: 400,
      data: { message: 'Invalid or expired token' }
    })
    expect(
      (
        await client.post('/admins/login', {
          username: 'ada@example.com',
          password: 'new secret'
        })
      ).status
    ).toBe(200)
  })

  it('lets users without a password set one', async () => {
    ada.hash = null
    await request('ada@example.com')
    expect(
      (
        await client.post('/admins/password-reset-confirm', {
          token: getToken(),
          password: 'new secret'
        })
      ).status
    ).toBe(204)
    expect(
      (
        await client.post('/admins/login', {
          username: 'ada@example.com',
          password: 'new secret'
        })
      ).status
    ).toBe(200)
  })

  it('rejects expired and tampered tokens', async () => {
    await request('ada@example.com')
    const token = getToken()
    const [id, time, signature] = token.split('.')
    const confirm = (token: string) =>
      client.post('/admins/password-reset-confirm', {
        token,
        password: 'new secret'
      })
    for (const tampered of [
      `${Buffer.from('2').toString('base64url')}.${time}.${signature}`,
      `${id}.${(parseInt(time, 36) + 1).toString(36)}.${signature}`,
      `${id}.${time}.${signature.slice(0, -1)}`,
      `.${time}.${signature}`,
      'garbage'
    ]) {
      expect((await confirm(tampered)).status).toBe(400)
    }
    expect((await confirm(undefined as any)).status).toBe(400)
    vi.advanceTimersByTime(60 * 60 * 1000)
    expect((await confirm(token)).data.message).toBe('Invalid or expired token')
    expect(ada.hash).not.toBe(null)
  })

  it('signs the values of the user with the first secret', () => {
    const feature = createPasswordReset({
      secrets: [...secrets, 'older secret'],
      source: customers,
      confirmUrl: '{token}',
      send
    })
    vi.setSystemTime(Date.UTC(2026, 0, 1))
    // HMAC-SHA256 over `["Customer-1",time,hash,lastLogin,username]`:
    const user = { ...ada, hash: 'hash', lastLogin: new Date() }
    feature.sendLink(createContext(), user)
    expect(send.mock.calls[0]![0].url).toBe(
      'MQ.mjuohs00.K7uAn90VappUNf7Z2Ago4lWBx3WDX6AYby1XYSmjCr8'
    )
  })

  it('takes durations as `expiresAfter` and `resendAfter`', async () => {
    const feature = createPasswordReset({
      secrets,
      source: customers,
      confirmUrl: '{token}',
      send,
      expiresAfter: '2m',
      resendAfter: '30s'
    })
    feature.sendLink(createContext(), ada)
    feature.sendLink(createContext(), ada)
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(30 * 1000)
    feature.sendLink(createContext(), ada)
    expect(send).toHaveBeenCalledTimes(2)
    const token = send.mock.calls[1]![0].url
    vi.advanceTimersByTime(119 * 1000)
    expect(await feature.findUser(token)).toBe(ada)
    vi.advanceTimersByTime(1000)
    expect(await feature.findUser(token)).toBe(null)
  })

  it('throws for invalid durations', () => {
    expect(() =>
      createPasswordReset({
        secrets,
        source: customers,
        confirmUrl: '{token}',
        send,
        expiresAfter: 'a while'
      })
    ).toThrow(`Invalid duration: 'a while'`)
  })

  it('accepts tokens of older secrets', async () => {
    const older = createPasswordReset({
      secrets: ['older'],
      source: customers,
      confirmUrl: '{token}',
      send
    })
    const rotated = createPasswordReset({
      secrets: ['newer', 'older'],
      source: customers,
      confirmUrl: '{token}',
      send
    })
    older.sendLink(createContext(), ada)
    const token = send.mock.calls[0]![0].url
    expect(await rotated.findUser(token)).toBe(ada)
    expect(
      await createPasswordReset({
        secrets,
        source: customers,
        confirmUrl: '{token}',
        send
      }).findUser(token)
    ).toBe(null)
  })

  it('uses getHash() and getLastLogin() for custom user columns', async () => {
    const customUser = {
      id: 7,
      email: 'zoe@example.com',
      passwordHash: 'hash-1',
      signedInAt: new Date('2026-01-01T00:00:00Z')
    }
    const customSource: UserSource<any> = {
      name: 'Member',
      findById: async id => (id === '7' ? customUser : null),
      findByUsername: async username =>
        username === customUser.email ? customUser : null,
      getUsername: user => user.email,
      getHash: user => user.passwordHash,
      getLastLogin: user => user.signedInAt,
      verifyPassword: async () => false,
      setPassword: async () => {},
      setLastLogin: async () => {}
    }
    const feature = createPasswordReset({
      secrets,
      source: customSource,
      confirmUrl: '{token}',
      send
    })
    feature.sendLink(createContext(), customUser)
    const token = send.mock.calls[0]![0].url
    expect(await feature.findUser(token)).toBe(customUser)

    // Changing the custom hash column invalidates the token:
    customUser.passwordHash = 'hash-2'
    expect(await feature.findUser(token)).toBe(null)

    // Restoring hash and advancing custom lastLogin also invalidates it:
    customUser.passwordHash = 'hash-1'
    customUser.signedInAt = new Date('2026-01-02T00:00:00Z')
    expect(await feature.findUser(token)).toBe(null)
  })

  it('rejects too-short passwords in password-reset-confirm', async () => {
    const { api } = setup({
      store,
      cookieName: 'customer.sess',
      source: customers,
      minPasswordLength: 10,
      passwordReset: {
        confirmUrl: 'https://example.com/admin/#password-reset={token}',
        send,
        onError
      }
    })
    const resetClient = createClient(api.fetch)
    await resetClient.post('/admins/password-reset', {
      username: 'ada@example.com'
    })
    const token = getToken()
    const hashBefore = ada.hash
    expect(
      await resetClient.post('/admins/password-reset-confirm', {
        token,
        password: 'nine99999'
      })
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
    expect(ada.hash).toBe(hashBefore)
    expect(
      (
        await resetClient.post('/admins/password-reset-confirm', {
          token,
          password: 'ten1234567'
        })
      ).status
    ).toBe(204)
    expect(ada.hash).not.toBe(hashBefore)
  })

  it('falls back to user.hash and user.lastLogin when a custom UserSource omits getHash() and getLastLogin()', async () => {
    const minimalUser = {
      id: 8,
      username: 'min@example.com',
      hash: 'hash-1',
      lastLogin: new Date('2026-01-01T00:00:00Z')
    }
    const minimalSource: UserSource<typeof minimalUser> = {
      name: 'Minimal',
      findById: async id => (id === '8' ? minimalUser : null),
      findByUsername: async username =>
        username === minimalUser.username ? minimalUser : null,
      getUsername: user => user.username,
      verifyPassword: async () => false,
      setPassword: async () => {},
      setLastLogin: async () => {}
    }
    const feature = createPasswordReset({
      secrets,
      source: minimalSource,
      confirmUrl: '{token}',
      send
    })
    feature.sendLink(createContext(), minimalUser)
    const token = send.mock.calls[0]![0].url
    expect(await feature.findUser(token)).toBe(minimalUser)

    minimalUser.hash = 'hash-2'
    expect(await feature.findUser(token)).toBe(null)

    minimalUser.hash = 'hash-1'
    minimalUser.lastLogin = new Date('2026-01-02T00:00:00Z')
    expect(await feature.findUser(token)).toBe(null)
  })
})
