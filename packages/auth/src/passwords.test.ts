import type { AddressInfo } from 'node:net'
import bcrypt from 'bcryptjs'
import { serve } from '@ditojs/server/node'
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

  describe('with many passwords', () => {
    it('compares one after another, also after a failed comparison', async () => {
      const { compare } = bcrypt
      let running = 0
      const counts: number[] = []
      const spy = vi.spyOn(bcrypt, 'compare').mockImplementation(
        async (password: string, hash: string) => {
          counts.push(++running)
          try {
            if (password === 'broken') throw new Error('Unable to compare')
            return await compare(password, hash)
          } finally {
            running--
          }
        }
      )
      try {
        expect(
          await Promise.allSettled(
            ['secret', 'broken', 'wrong', 'secret'].map(password =>
              verifyPassword(password, ada.hash)
            )
          )
        ).toMatchObject([
          { value: true },
          { reason: { message: 'Unable to compare' } },
          { value: false },
          { value: true }
        ])
        expect(counts).toEqual([1, 1, 1, 1])
      } finally {
        spy.mockRestore()
      }
    })

    it('refuses further ones while 50 wait', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 53 }, () => verifyPassword('secret', ada.hash))
      )
      expect(results.slice(0, 51)).toEqual(
        Array(51).fill({ status: 'fulfilled', value: true })
      )
      expect(results.slice(51)).toMatchObject(
        Array(2).fill({ reason: { status: 503 } })
      )
      expect(await verifyPassword('secret', ada.hash)).toBe(true)
    })

    it('answers 503 with `Retry-After`, alike for all usernames', async () => {
      const { api } = setup({ store, source: admins })
      const client = createClient(api.fetch)
      const waiting = Array.from({ length: 51 }, () =>
        verifyPassword('secret', ada.hash)
      )
      const [known, unknown] = await Promise.all(
        ['ada', 'nobody'].map(username =>
          client.post('/admins/login', { username, password: 'secret' })
        )
      )
      expect(known).toMatchObject({
        status: 503,
        data: { message: 'Service Unavailable' }
      })
      expect(known.headers.get('Retry-After')).toBe('5')
      expect(unknown).toEqual(known)
      await Promise.all(waiting)
    })

    it('answers other requests in between', async () => {
      const { api } = setup({ store, source: admins })
      const { server, close } = await serve(api, { host: '127.0.0.1' })
      try {
        const { port } = server.address() as AddressInfo
        let compared = 0
        const hash = await bcrypt.hash('secret', hashRounds)
        const passwords = Array.from({ length: 20 }, async () => {
          await verifyPassword('secret', hash)
          compared++
        })
        const response = await fetch(
          `http://127.0.0.1:${port}/admins/capabilities`
        )
        expect(response.status).toBe(200)
        expect(compared).toBeLessThan(20)
        await Promise.all(passwords)
      } finally {
        await close()
      }
    })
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
