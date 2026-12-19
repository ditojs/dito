import bcrypt from 'bcryptjs'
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

describe('verifyLogin()', () => {
  it('resolves to the user of the username and password', async () => {
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(ada)
  })

  it('resolves to null for wrong passwords', async () => {
    expect(await verifyLogin(admins, 'ada', 'wrong')).toBe(null)
    expect(await verifyLogin(admins, 'ada', 1234)).toBe(null)
    expect(await verifyLogin(admins, 'ada', Object.create(null))).toBe(null)
  })

  it('compares unknown users like known ones', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')
    expect(await verifyLogin(admins, 'nobody', 'secret')).toBe(null)
    expect(await verifyLogin(admins, 1234, 'secret')).toBe(null)
    expect(compare).toHaveBeenCalledTimes(2)
    compare.mockRestore()
  })

  it('resolves to null for users without a password', async () => {
    ada.hash = null
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(null)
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
