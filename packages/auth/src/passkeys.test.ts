import * as webAuthn from '@simplewebauthn/server'
import {
  createSource,
  createStore,
  createUser,
  setup,
  type TestStore,
  type TestUser
} from './test/helpers.ts'
import { createClient } from '../../server/src/test/client.ts'

// A real authenticator can't sign in tests, so the verifications are mocked
// at the boundary of `@simplewebauthn/server`. The options are real.
vi.mock('@simplewebauthn/server', async original => ({
  ...(await original<typeof import('@simplewebauthn/server')>()),
  verifyRegistrationResponse: vi.fn(),
  verifyAuthenticationResponse: vi.fn()
}))

const verifyRegistration = vi.mocked(webAuthn.verifyRegistrationResponse)
const verifyAuthentication = vi.mocked(webAuthn.verifyAuthenticationResponse)

// 1Password's AAGUID, which `aaguids` names.
const aaguid = 'bada5566-a7aa-401f-bd96-45619a55120d'

let store: TestStore
let ada: TestUser
let bob: TestUser
let client: ReturnType<typeof createClient>

const clientData = (origin: string) =>
  Buffer.from(JSON.stringify({ origin })).toString('base64url')

const answer = (id: string, origin = 'https://example.com') => ({
  id,
  rawId: id,
  type: 'public-key',
  response: { clientDataJSON: clientData(origin) }
})

beforeEach(async () => {
  verifyRegistration.mockReset()
  verifyAuthentication.mockReset()
  store = createStore()
  ada = await createUser(1, 'ada', 'secret')
  bob = await createUser(2, 'bob', 'secret')
  const source = createSource('Admin', [ada, bob])
  const { api } = setup({
    store,
    source,
    name: 'Dito',
    passkeys: true
  })
  client = createClient(api.fetch)
})

async function register(id: string, provider = aaguid) {
  const options = (await client.post('/admins/passkey-options')).data
  verifyRegistration.mockResolvedValueOnce({
    verified: true,
    registrationInfo: {
      aaguid: provider,
      credential: {
        id,
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
        transports: ['internal']
      }
    }
  } as any)
  const response = await client.post('/admins/passkeys', answer(id))
  return { options, response }
}

describe('passkeys()', () => {
  it('needs a name', () => {
    expect(() =>
      setup({ store, source: createSource('Admin', [ada]), passkeys: true })
    ).toThrow('Unable to use passkeys without a `name`.')
  })

  it('registers passkeys', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const { options, response } = await register('key-1')
    expect(options).toMatchObject({
      rp: { name: 'Dito', id: 'example.com' },
      user: { name: 'ada' },
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required'
      }
    })
    expect(verifyRegistration).toHaveBeenCalledWith({
      response: answer('key-1'),
      expectedChallenge: options.challenge,
      expectedRPID: 'example.com',
      expectedOrigin: 'https://example.com'
    })
    expect(response).toMatchObject({
      status: 200,
      data: { id: 1, name: '1Password', lastUsedAt: null }
    })
    // A challenge works once:
    expect(
      await client.post('/admins/passkeys', answer('key-1'))
    ).toMatchObject({
      status: 400,
      data: { message: 'Missing or expired passkey challenge' }
    })
    // The same authenticator isn't registered twice:
    const second = (await client.post('/admins/passkey-options')).data
    expect(second.excludeCredentials).toEqual([
      { id: 'key-1', type: 'public-key', transports: ['internal'] }
    ])
    const list = (await client.get('/admins/passkeys')).data
    expect(list).toEqual([
      {
        id: 1,
        name: '1Password',
        createdAt: expect.any(String),
        lastUsedAt: null
      }
    ])
    expect((await client.delete('/admins/passkeys/2')).status).toBe(404)
    for (const id of ['abc', '1.5', '0', '99999999999']) {
      expect((await client.delete(`/admins/passkeys/${id}`)).status).toBe(404)
    }
    expect((await client.delete('/admins/passkeys/1')).status).toBe(204)
    expect((await client.get('/admins/passkeys')).data).toEqual([])
  })

  it('deletes passkeys with the ids of the credentials model', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await register('key-1')
    const id = '2f1b6c1e-8a53-4d0e-9b6a-6f3a5f0a7c11'
    store.credentials[0].id = id
    expect((await client.delete('/admins/passkeys/abc')).status).toBe(404)
    expect((await client.delete(`/admins/passkeys/${id}`)).status).toBe(204)
    expect(store.credentials).toEqual([])
  })

  it('ends with password resets, but not with password changes', async () => {
    const send = vi.fn()
    const { api } = setup({
      store,
      source: createSource('Admin', [ada, bob]),
      name: 'Dito',
      passkeys: true,
      passwordReset: { confirmUrl: 'https://example.com/#{token}', send }
    })
    client = createClient(api.fetch)
    for (const username of ['bob', 'ada']) {
      await client.post('/admins/login', { username, password: 'secret' })
      await register(`key-${username}`)
    }
    await client.post('/admins/password', { password: 'changed' })
    expect((await client.get('/admins/passkeys')).data).toHaveLength(1)
    await client.post('/admins/password-reset', { username: 'ada' })
    const token = send.mock.calls[0][0].url.split('#')[1]
    const reset = (password: string) =>
      client.post('/admins/password-reset-confirm', { token, password })
    expect((await reset('')).status).toBe(400)
    expect(store.credentials).toHaveLength(2)
    expect((await reset('new secret')).status).toBe(204)
    expect(store.credentials.map(({ key }) => key)).toEqual(['key-bob'])
  })

  it('answers failed registrations with 400', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await client.post('/admins/passkey-options')
    verifyRegistration.mockRejectedValueOnce(new Error('Unexpected origin'))
    expect(
      await client.post('/admins/passkeys', answer('key-1', 'https://evil.com'))
    ).toMatchObject({ status: 400, data: { message: 'Unexpected origin' } })
    expect(verifyRegistration.mock.calls[0][0].expectedOrigin).toBe(
      'https://example.com'
    )
    await client.post('/admins/passkey-options')
    verifyRegistration.mockResolvedValueOnce({ verified: false })
    expect(
      await client.post('/admins/passkeys', answer('key-1'))
    ).toMatchObject({ status: 400, data: { message: 'Passkey is incorrect' } })
    expect(store.credentials).toEqual([])
  })

  it('names the passkeys of unlisted providers `Passkey`', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    const { response } = await register(
      'key-1',
      '00000000-0000-0000-0000-000000000000'
    )
    expect(response.data.name).toBe('Passkey')
  })

  it('expects the origins of the options', async () => {
    const { api } = setup({
      store,
      source: createSource('Admin', [ada]),
      name: 'Dito',
      passkeys: { origins: ['https://admin.example.com'] }
    })
    client = createClient(api.fetch)
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await register('key-1')
    expect(verifyRegistration.mock.calls[0][0].expectedOrigin).toEqual([
      'https://admin.example.com'
    ])
  })

  it('logs in with a passkey', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await register('key-1')
    await client.post('/admins/logout')
    const options = (await client.post('/admins/passkey-login-options')).data
    expect(options).toMatchObject({
      rpId: 'example.com',
      userVerification: 'required'
    })
    verifyAuthentication.mockResolvedValueOnce({
      verified: true,
      authenticationInfo: { newCounter: 5 }
    } as any)
    const response = await client.post('/admins/passkey-login', answer('key-1'))
    expect(response.data).toMatchObject({ user: { id: 1 } })
    expect(verifyAuthentication.mock.calls[0][0]).toMatchObject({
      expectedChallenge: options.challenge,
      credential: { id: 'key-1', counter: 0, transports: ['internal'] }
    })
    const [{ data, lastUsedAt }] = store.credentials
    expect(data.counter).toBe(5)
    expect(lastUsedAt).not.toBe(null)
  })

  it('rejects unknown and failing passkeys', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await register('key-1')
    await client.post('/admins/logout')
    await client.post('/admins/passkey-login-options')
    expect(
      await client.post('/admins/passkey-login', answer('unknown'))
    ).toMatchObject({
      status: 401,
      data: { message: 'Passkey is incorrect' }
    })
    // The unknown passkey used up the challenge:
    expect(
      (await client.post('/admins/passkey-login', answer('key-1'))).status
    ).toBe(400)
    await client.post('/admins/passkey-login-options')
    verifyAuthentication.mockRejectedValueOnce(new Error('Bad signature'))
    expect(
      await client.post('/admins/passkey-login', answer('key-1'))
    ).toMatchObject({ status: 401, data: { message: 'Passkey is incorrect' } })
    await client.post('/admins/passkey-login-options')
    expect(
      await client.post('/admins/passkey-login', { id: 1 })
    ).toMatchObject({ status: 401, data: { message: 'Passkey is incorrect' } })
    expect((await client.get('/admins/self')).data).toBe(undefined)
  })

  it('confirms the access only with the own passkey', async () => {
    await client.post('/admins/login', { username: 'bob', password: 'secret' })
    await register('key-bob')
    await client.post('/admins/logout')
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await client.post('/admins/passkey-login-options')
    verifyAuthentication.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 1 }
    } as any)
    expect(
      await client.post('/admins/confirm-access', {
        passkey: answer('key-bob')
      })
    ).toMatchObject({ status: 401, data: { message: 'Passkey is incorrect' } })
    await client.post('/admins/logout')
    await client.post('/admins/login', { username: 'bob', password: 'secret' })
    await client.post('/admins/passkey-login-options')
    expect(
      (
        await client.post('/admins/confirm-access', {
          passkey: answer('key-bob')
        })
      ).status
    ).toBe(204)
  })

  it('clears pending registration challenges when another user logs in', async () => {
    await client.post('/admins/login', { username: 'ada', password: 'secret' })
    await client.post('/admins/passkey-options')
    await client.post('/admins/login', { username: 'bob', password: 'secret' })
    expect(
      await client.post('/admins/passkeys', answer('key-ada'))
    ).toMatchObject({
      status: 400,
      data: { message: 'Missing or expired passkey challenge' }
    })
  })

  it('needs a login and confirmed access', async () => {
    expect((await client.get('/admins/passkeys')).status).toBe(401)
    expect((await client.post('/admins/passkey-options')).status).toBe(401)
  })
})
