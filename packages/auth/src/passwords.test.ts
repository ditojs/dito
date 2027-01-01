import type { AddressInfo } from 'node:net'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import bcrypt from 'bcryptjs'
import { serve } from '@ditojs/server/node'
import {
  hashPassword,
  hashPasswordSync,
  verifyPassword
} from './internal.ts'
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

const argon2Hash = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/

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

describe('hashPassword()', () => {
  it('stores Argon2id with its settings and a salt', async () => {
    const hashes = [
      await hashPassword('secret'),
      await hashPassword('secret'),
      hashPasswordSync('secret')
    ]
    expect(new Set(hashes).size).toBe(3)
    for (const hash of hashes) {
      expect(hash).toMatch(argon2Hash)
      expect(await verifyPassword('secret', hash)).toBe(true)
      expect(await verifyPassword('wrong', hash)).toBe(false)
    }
  })

  it('uses the whole password', async () => {
    const start = 'ä'.repeat(36)
    const hash = await hashPassword(`${start}secret`)
    expect(await verifyPassword(`${start}secret`, hash)).toBe(true)
    expect(await verifyPassword(`${start}wrong`, hash)).toBe(false)
  })
})

describe('verifyPassword()', () => {
  it('verifies the hashes of other implementations', async () => {
    // From the tests of the reference implementation of Argon2:
    const hash = (
      '$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$' +
      'CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc'
    )
    expect(await verifyPassword('password', hash)).toBe(true)
    expect(await verifyPassword('differentpassword', hash)).toBe(false)
  })

  it('refuses unknown hashes', async () => {
    for (const hash of ['secret', '$argon2id$', '$argon2i$v=19$m=8,t=1,p=1$']) {
      expect(await verifyPassword('secret', hash)).toBe(false)
    }
  })

  it('runs both methods for all failures, and one for right passwords', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')
    const derive = vi.spyOn(crypto, 'timingSafeEqual')
    // For the named imports to see the spy:
    syncBuiltinESMExports()
    try {
      const hash = await hashPassword('secret')
      for (const [password, stored, bcryptCount, argon2Count] of [
        ['secret', hash, 0, 1],
        ['wrong', hash, 1, 1],
        ['secret', ada.hash, 1, 0],
        ['wrong', ada.hash, 1, 1],
        ['secret', null, 1, 1]
      ] as const) {
        compare.mockClear()
        derive.mockClear()
        expect(await verifyPassword(password, stored)).toBe(
          password === 'secret' && !!stored
        )
        expect(compare).toHaveBeenCalledTimes(bcryptCount)
        expect(derive).toHaveBeenCalledTimes(argon2Count)
      }
    } finally {
      compare.mockRestore()
      derive.mockRestore()
      syncBuiltinESMExports()
    }
  })

  it('verifies plain strings against a hash and always runs one comparison', async () => {
    const hash = await bcrypt.hash('secret', 10)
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
        const hash = await bcrypt.hash('secret', 10)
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

describe('the hashes of older versions', () => {
  it('are replaced on logins with the right password', async () => {
    const { hash } = ada
    expect(await verifyLogin(admins, 'ada', 'wrong')).toBe(null)
    expect(ada.hash).toBe(hash)
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(ada)
    expect(ada.hash).toMatch(argon2Hash)
    const converted = ada.hash
    expect(await verifyLogin(admins, 'ada', 'secret')).toBe(ada)
    expect(ada.hash).toBe(converted)
  })

  it('stay with sources without `setHash()`', async () => {
    const { hash } = ada
    const { setHash, ...source } = admins
    expect(await verifyLogin(source, 'ada', 'secret')).toBe(ada)
    expect(ada.hash).toBe(hash)
  })

  it('keep the session that verifies, and end the others', async () => {
    const source = { ...admins, setHash: undefined as any }
    const { api } = setup({
      store,
      source,
      controllers: [
        {
          path: 'members',
          authorize: true,
          actions: {
            'post verify': async () => {
              await verifyLogin(source, 'ada', 'secret')
            }
          }
        }
      ]
    })
    const [client, other] = [createClient(api.fetch), createClient(api.fetch)]
    for (const { post } of [client, other]) {
      await post('/admins/login', { username: 'ada', password: 'secret' })
    }
    source.setHash = admins.setHash
    await client.post('/members/verify')
    expect(ada.hash).toMatch(argon2Hash)
    expect((await client.get('/admins/self')).data).toMatchObject({ id: 1 })
    expect((await other.get('/admins/self')).data).toBe(undefined)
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
