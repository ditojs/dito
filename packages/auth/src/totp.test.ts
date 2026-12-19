import { TOTP } from 'otpauth'
import { createTotp } from './totp.ts'
import {
  createSource,
  createStore,
  createUser,
  setup,
  type TestStore,
  type TestUser
} from './test/helpers.ts'
import { createClient } from '../../server/src/test/client.ts'

let store: TestStore
let ada: TestUser
let users: TestUser[]
let credentials: ReturnType<typeof setup>['credentials']
let client: ReturnType<typeof createClient>
let other: ReturnType<typeof createClient>
let secret: string

const generate = (offset = 0, key = secret) =>
  new TOTP({ secret: key }).generate({ timestamp: Date.now() + offset })

const login = (browser = client) =>
  browser.post('/admins/login', { username: 'ada', password: 'secret' })

const getTotpData = () => store.credentials[0].data

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  store = createStore()
  ada = await createUser(1, 'ada', 'secret')
  users = [ada]
  const source = createSource('Admin', users)
  const { api, ...rest } = setup({
    store,
    source,
    name: 'Dito',
    totp: { secret: 'a long secret' }
  })
  credentials = rest.credentials
  client = createClient(api.fetch)
  other = createClient(api.fetch)
})

afterEach(() => {
  vi.useRealTimers()
})

async function setUpTotp() {
  await login()
  const { data } = await client.post('/admins/totp')
  secret = data.secret
  const response = await client.post('/admins/totp-confirm', {
    code: generate()
  })
  return response.data.backupCodes as string[]
}

// Start the setup in two browsers, and resolve to the code of each.
async function startSetups() {
  const codes: string[] = []
  for (const browser of [client, other]) {
    await login(browser)
    const { data } = await browser.post('/admins/totp')
    codes.push(generate(0, data.secret))
  }
  return codes
}

describe('totp()', () => {
  it('needs a name and a secret', () => {
    const source = createSource('Admin', users)
    expect(() =>
      setup({ store, source, totp: { secret: 'a long secret' } })
    ).toThrow('Unable to use TOTP without a `name`.')
    expect(() =>
      setup({ store, source, name: 'Dito', totp: { secret: '' } })
    ).toThrow('Unable to use TOTP without a secret.')
  })

  it('sets up a secret with a code', async () => {
    await login()
    expect((await client.get('/admins/totp')).data).toEqual({
      enabled: false,
      backupCodes: 0
    })
    const { data } = await client.post('/admins/totp')
    expect(data.uri).toMatch(/^otpauth:\/\/totp\/Dito:ada\?.*issuer=Dito/)
    secret = data.secret
    expect(
      await client.post('/admins/totp-confirm', { code: '000000' })
    ).toMatchObject({ status: 401, data: { message: 'Code is incorrect' } })
    const response = await client.post('/admins/totp-confirm', {
      code: generate()
    })
    expect(response.status).toBe(200)
    expect(response.data.backupCodes).toHaveLength(10)
    expect(response.data.backupCodes[0]).toMatch(/^[\da-f]{5}-[\da-f]{5}$/)
    expect((await client.get('/admins/totp')).data).toEqual({
      enabled: true,
      backupCodes: 10
    })
    const [{ data: stored, userId, key }] = store.credentials
    expect([userId, key]).toEqual(['1', 'totp:Admin-1'])
    // The secret and the backup codes aren't stored as they are:
    expect(stored.secret).not.toContain(secret)
    expect(stored.backupCodes).not.toContain(response.data.backupCodes[0])
    expect((await client.post('/admins/totp')).status).toBe(409)
    expect(
      (await client.post('/admins/totp-confirm', { code: generate() })).status
    ).toBe(400)
  })

  it('sets up a secret beside passkeys with any credential id', async () => {
    // Authenticators choose the ids of their passkeys, of base64url characters:
    const bob = await createUser(2, 'bob', 'secret')
    await credentials.insert(bob, 'passkey', { key: 'totp-Admin-1', data: {} })
    expect(await setUpTotp()).toHaveLength(10)
  })

  it('keeps the secret that is confirmed first', async () => {
    const [code, otherCode] = await startSetups()
    expect(
      (await client.post('/admins/totp-confirm', { code })).status
    ).toBe(200)
    expect(
      await other.post('/admins/totp-confirm', { code: otherCode })
    ).toMatchObject({
      status: 409,
      data: { message: 'TOTP is already set up' }
    })
    expect(store.credentials).toHaveLength(1)
  })

  it('keeps one of two secrets that are confirmed at once', async () => {
    const [code, otherCode] = await startSetups()
    // Hold both confirmations until each has found no credential, which the
    // store in memory doesn't let happen by itself:
    const { findFirst } = credentials
    const found = Promise.withResolvers<void>()
    let count = 0
    vi.spyOn(credentials, 'findFirst').mockImplementation(async (...args) => {
      const credential = await findFirst(...args)
      if (++count === 2) found.resolve()
      await found.promise
      return credential
    })
    const responses = await Promise.all([
      client.post('/admins/totp-confirm', { code }),
      other.post('/admins/totp-confirm', { code: otherCode })
    ])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(store.credentials).toHaveLength(1)
  })

  it('keeps the pending secret when the credential fails to store', async () => {
    await login()
    secret = (await client.post('/admins/totp')).data.secret
    // The store in memory doesn't fail by itself:
    vi.spyOn(credentials, 'insert').mockRejectedValueOnce(new Error('Failed'))
    const confirm = () =>
      client.post('/admins/totp-confirm', { code: generate() })
    expect((await confirm()).status).toBe(500)
    expect((await confirm()).status).toBe(200)
  })

  it('needs a pending secret that has not expired', async () => {
    await login()
    expect(
      await client.post('/admins/totp-confirm', { code: '000000' })
    ).toMatchObject({
      status: 400,
      data: { message: 'Missing or expired TOTP confirmation' }
    })
    secret = (await client.post('/admins/totp')).data.secret
    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    expect(
      (await client.post('/admins/totp-confirm', { code: generate() })).status
    ).toBe(400)
  })

  it('logs in with a code after the password', async () => {
    await setUpTotp()
    await client.post('/admins/logout')
    expect(await login()).toMatchObject({
      status: 200,
      data: { codeRequired: true }
    })
    expect((await client.get('/admins/self')).data).toBe(undefined)
    const pendingId = client.jar.get('admin.sess')
    expect(
      await client.post('/admins/login-code', { code: '000000' })
    ).toMatchObject({
      status: 401,
      data: { message: 'Code is incorrect' }
    })
    // The code that confirmed the secret can't be used again:
    expect(
      (await client.post('/admins/login-code', { code: generate() })).status
    ).toBe(401)
    vi.advanceTimersByTime(30_000)
    const response = await client.post('/admins/login-code', {
      code: generate()
    })
    expect(response.data).toMatchObject({ user: { id: 1 } })
    expect(client.jar.get('admin.sess')).not.toBe(pendingId)
    expect(
      (await client.post('/admins/login-code', { code: generate(30_000) }))
        .status
    ).toBe(400)
  })

  it('expires pending logins', async () => {
    await setUpTotp()
    await client.post('/admins/logout')
    await login()
    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    expect(
      await client.post('/admins/login-code', { code: generate() })
    ).toMatchObject({
      status: 400,
      data: { message: 'Missing or expired login' }
    })
  })

  it('rejects the codes of pending logins once TOTP is off', async () => {
    await setUpTotp()
    expect((await login(other)).data).toEqual({ codeRequired: true })
    await client.delete('/admins/totp')
    vi.advanceTimersByTime(30_000)
    expect(
      await other.post('/admins/login-code', { code: generate() })
    ).toMatchObject({ status: 401, data: { message: 'Code is incorrect' } })
  })

  it('rejects the codes of pending logins once the password changed', async () => {
    await setUpTotp()
    expect((await login(other)).data).toEqual({ codeRequired: true })
    expect(
      (await client.post('/admins/password', { password: 'another secret' }))
        .status
    ).toBe(204)
    vi.advanceTimersByTime(30_000)
    expect(
      await other.post('/admins/login-code', { code: generate() })
    ).toMatchObject({ status: 401, data: { message: 'Code is incorrect' } })
  })

  it('rejects the codes of pending logins of deleted users', async () => {
    await setUpTotp()
    await login(other)
    users.pop()
    vi.advanceTimersByTime(30_000)
    expect(
      await other.post('/admins/login-code', { code: generate() })
    ).toMatchObject({ status: 401, data: { message: 'Code is incorrect' } })
  })

  it('accepts each backup code once', async () => {
    const [backupCode] = await setUpTotp()
    await client.post('/admins/logout')
    await login()
    expect(
      (
        await client.post('/admins/login-code', {
          code: backupCode.toUpperCase()
        })
      ).data.user.id
    ).toBe(1)
    expect((await client.get('/admins/totp')).data.backupCodes).toBe(9)
    await client.post('/admins/logout')
    await login()
    expect(
      (await client.post('/admins/login-code', { code: backupCode })).status
    ).toBe(401)
  })

  it('locks the codes after 10 failures', async () => {
    await setUpTotp()
    await client.post('/admins/logout')
    await login()
    for (let i = 1; i < 10; i++) {
      expect(
        (await client.post('/admins/login-code', { code: '000000' })).status
      ).toBe(401)
    }
    // The failures are stored, outside of any request transaction:
    expect(getTotpData().failures).toBe(9)
    const locked = await client.post('/admins/login-code', { code: '000000' })
    expect(locked).toMatchObject({
      status: 429,
      data: { message: 'Too many attempts' }
    })
    expect(locked.headers.get('Retry-After')).toBe('900')
    vi.advanceTimersByTime(30_000)
    const stillLocked = await client.post('/admins/login-code', {
      code: generate()
    })
    expect(stillLocked.status).toBe(429)
    expect(stillLocked.headers.get('Retry-After')).toBe('870')
    vi.advanceTimersByTime(15 * 60 * 1000)
    // The pending login expired meanwhile:
    await login()
    expect(
      (await client.post('/admins/login-code', { code: generate() })).data.user
        .id
    ).toBe(1)
    expect(getTotpData()).toMatchObject({
      failures: 0,
      lockedUntil: null
    })
  })

  it('asks for a code to confirm the access', async () => {
    await setUpTotp()
    expect(
      await client.post('/admins/confirm-access', { password: 'secret' })
    ).toMatchObject({ status: 200, data: { codeRequired: true } })
    vi.advanceTimersByTime(30_000)
    expect(
      (
        await client.post('/admins/confirm-access', {
          password: 'secret',
          code: '000000'
        })
      ).status
    ).toBe(401)
    expect(
      (
        await client.post('/admins/confirm-access', {
          password: 'secret',
          code: generate()
        })
      ).status
    ).toBe(204)
    expect((await client.delete('/admins/totp')).status).toBe(204)
    expect((await client.get('/admins/totp')).data.enabled).toBe(false)
  })

  it('rejects users with TOTP when the app no longer uses it', async () => {
    await setUpTotp()
    const { api } = setup({ store, source: createSource('Admin', [ada]) })
    const plain = createClient(api.fetch)
    // Keep the log of the default `onError` out of the output:
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(
      await plain.post('/admins/login', { username: 'ada', password: 'secret' })
    ).toMatchObject({
      status: 401,
      data: { message: 'Password or username is incorrect' }
    })
    // The session of an earlier login can't confirm the access either:
    plain.jar.set('admin.sess', client.jar.get('admin.sess')!)
    expect(
      await plain.post('/admins/confirm-access', { password: 'secret' })
    ).toMatchObject({ status: 401, data: { message: 'Password is incorrect' } })
    // Both are reported as misconfiguration:
    expect(log).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith(
      new Error(
        'Unable to authenticate users with TOTP without the `totp` option.'
      )
    )
    log.mockRestore()
  })

  it('rejects non-coercible codes with 401 instead of 500', async () => {
    await setUpTotp()
    await client.post('/admins/logout')
    await login()
    expect(
      (
        await client.post('/admins/login-code', {
          code: { toString: null, valueOf: null }
        })
      ).status
    ).toBe(401)
  })

  it('clears pendingTotp when another user logs in', async () => {
    const bob = await createUser(2, 'bob', 'secret')
    users.push(bob)
    await login()
    secret = (await client.post('/admins/totp')).data.secret
    await client.post('/admins/login', { username: 'bob', password: 'secret' })
    expect(
      (await client.post('/admins/totp-confirm', { code: generate() })).status
    ).toBe(400)
  })
})
