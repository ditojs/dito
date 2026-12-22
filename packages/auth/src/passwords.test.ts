import bcrypt from 'bcryptjs'
import { hashRounds, verifyPassword } from './internal.ts'
import { login, setPassword, verifyLogin } from './passwords.ts'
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
let admins: ReturnType<typeof createSource>

beforeEach(async () => {
  store = createStore()
  ada = await createUser(1, 'ada', 'secret')
  users = [ada, await createUser(2, 'bob', 'secret')]
  admins = createSource('Admin', users)
})

describe('verifyPassword()', () => {
  it('verifies plain strings against a hash and always runs one comparison', async () => {
    const hash = await bcrypt.hash('secret', hashRounds)
    const compare = vi.spyOn(bcrypt, 'compare')
    try {
      expect(await verifyPassword('secret', hash)).toBe(true)
      expect(compare).toHaveBeenCalledTimes(1)

      compare.mockClear()
      expect(await verifyPassword('wrong', hash)).toBe(false)
      expect(compare).toHaveBeenCalledTimes(1)

      for (const missing of [undefined, null, '']) {
        compare.mockClear()
        expect(await verifyPassword('secret', missing)).toBe(false)
        expect(compare).toHaveBeenCalledTimes(1)

        compare.mockClear()
        expect(await verifyPassword('', missing)).toBe(false)
        expect(compare).toHaveBeenCalledTimes(1)
      }

      for (const invalid of [
        1234,
        null,
        undefined,
        Object.create(null),
        new String('secret')
      ]) {
        compare.mockClear()
        expect(await verifyPassword(invalid, hash)).toBe(false)
        expect(compare).toHaveBeenCalledTimes(1)
      }
    } finally {
      compare.mockRestore()
    }
  })
})

describe('verifyLogin()', () => {
  it('resolves to the user of the username and password', async () => {
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(ada)
  })

  it('resolves to null for wrong passwords', async () => {
    expect(await verifyLogin(admins, 'ada', 'wrong')).toBe(null)
    expect(await verifyLogin(admins, 'ada', 1234)).toBe(null)
    expect(await verifyLogin(admins, 'ada', Object.create(null))).toBe(null)
    expect(await verifyLogin(admins, 'ada', new String('secret'))).toBe(null)
  })

  it('runs exactly one comparison for known, unknown, hashless, and non-string logins', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')
    try {
      expect(await verifyLogin(admins, 'ada', 'secret')).toBe(ada)
      expect(compare).toHaveBeenCalledTimes(1)

      compare.mockClear()
      expect(await verifyLogin(admins, 'nobody', 'secret')).toBe(null)
      expect(compare).toHaveBeenCalledTimes(1)

      compare.mockClear()
      expect(await verifyLogin(admins, 1234, 'secret')).toBe(null)
      expect(compare).toHaveBeenCalledTimes(1)

      compare.mockClear()
      expect(await verifyLogin(admins, 'ada', 1234)).toBe(null)
      expect(compare).toHaveBeenCalledTimes(1)

      ada.hash = null
      compare.mockClear()
      expect(await verifyLogin(admins, 'ada', 'secret')).toBe(null)
      expect(compare).toHaveBeenCalledTimes(1)
    } finally {
      compare.mockRestore()
    }
  })
})

describe('setPassword()', () => {
  it('sets the password outside of a request', async () => {
    await setPassword(admins, ada, 'new secret')
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(null)
    expect(await verifyLogin(admins, 'ada', 'new secret')).toBe(ada)
  })
})

describe('login()', () => {
  it('refuses users of another source', async () => {
    const members = createSource('Member', users)
    const { api } = setup({
      store,
      source: admins,
      controllers: [
        {
          path: 'members',
          authorize: true,
          actions: { 'post login': () => login(members, ada) }
        }
      ]
    })
    const client = createClient(api.fetch)
    expect((await client.post('/members/login')).status).toBe(500)
    expect(ada.lastLogin).toBe(null)
  })
})
