import { createUsers } from '@ditojs/auth'
import type { ModelProperties } from '@ditojs/objection'
import { HttpError } from '@ditojs/server'
import {
  Model,
  SessionModel,
  TimestampedModel,
  UserMixin
} from '@ditojs/objection'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './setup.js'

class Shelf extends TimestampedModel {
  declare id: number
  declare label: string
  declare curatorId: number | null
  declare createdAt: Date
  declare updatedAt: Date

  static override properties: ModelProperties = {
    label: {
      type: 'string',
      required: true
    },
    curatorId: {
      type: 'integer',
      nullable: true
    }
  }

  static override relations = {
    curator: {
      relation: 'belongsTo' as const,
      from: 'Shelf.curatorId',
      to: 'Librarian.id'
    }
  }
}

class Session extends SessionModel {}

// Users that log in with their email.
class Librarian extends UserMixin(TimestampedModel) {
  declare id: number
  declare email: string
  declare hash: string
  declare isActive: boolean
  declare roles: string[]

  static override properties: ModelProperties = {
    email: {
      type: 'string',
      required: true
    },
    isActive: {
      type: 'boolean',
      default: true
    },
    roles: {
      type: 'array',
      items: { type: 'string' },
      default: []
    }
  }
}

class Account extends Model {
  static setupClasses: string[] = []

  static override setup() {
    super.setup()
    Account.setupClasses.push(this.name)
  }
}

// Users with a custom minPasswordLength, set up through their base class too.
class Patron extends UserMixin(Account) {
  declare id: number
  declare username: string
  declare hash: string

  static override properties: ModelProperties = {
    username: {
      type: 'string',
      required: true
    }
  }
}

const app = createTestApp({ models: { Session, Shelf, Librarian, Patron } })
createUsers(Librarian, {
  secrets: ['test-secret'],
  session: { expiresAfter: '1h' },
  properties: { username: 'email' }
})
createUsers(Patron, {
  secrets: ['test-secret'],
  session: { expiresAfter: '1h' },
  minPasswordLength: 4
})

function createLibrarian(json: Record<string, any>) {
  return Librarian.fromJson(json)
}

let alice: Librarian
let bob: Librarian

beforeAll(async () => {
  await app.setup()
  await createTestDatabase(app)
  // The computed `password` property isn't stored in the database.
  await app.adapter.knex.schema.alterTable('Librarian', table => {
    table.dropColumn('password')
  })
  alice = await Librarian.query().insertAndFetch({
    email: 'alice@example.com',
    password: 'open sesame',
    roles: ['curator', 'lender']
  } as any)
  bob = await Librarian.query().insertAndFetch({
    email: 'bob@example.com',
    password: 'long retired',
    isActive: false
  } as any)
})

afterAll(async () => {
  await destroyTestApp(app)
})

describe('TimestampedMixin', () => {
  afterEach(async () => {
    await Shelf.query().delete()
  })

  it('sets `createdAt` and `updatedAt` on insert', async () => {
    const before = Date.now()
    const shelf = await Shelf.query().insertAndFetch({ label: 'Poetry' })
    expect(shelf.createdAt).toBeInstanceOf(Date)
    expect(shelf.updatedAt).toEqual(shelf.createdAt)
    expect(shelf.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  it('ignores passed time stamps on insert', async () => {
    const shelf = await Shelf.query().insertAndFetch({
      label: 'Poetry',
      createdAt: new Date('2000-01-01T00:00:00.000Z')
    } as any)
    expect(shelf.createdAt.getFullYear()).toBeGreaterThan(2000)
  })

  it('only updates `updatedAt` on patch', async () => {
    const shelf = await Shelf.query().insertAndFetch({ label: 'Poetry' })
    await new Promise(resolve => setTimeout(resolve, 10))
    const patched = await Shelf.query().patchAndFetchById(shelf.id, {
      label: 'Prose'
    })
    expect(patched.label).toBe('Prose')
    expect(patched.createdAt).toEqual(shelf.createdAt)
    expect(patched.updatedAt.getTime()).toBeGreaterThan(
      shelf.updatedAt.getTime()
    )
  })

  it('ignores a passed `createdAt` on patch', async () => {
    const shelf = await Shelf.query().insertAndFetch({ label: 'Poetry' })
    const patched = await Shelf.query().patchAndFetchById(shelf.id, {
      label: 'Prose',
      createdAt: new Date('2000-01-01T00:00:00.000Z')
    } as any)
    expect(patched.label).toBe('Prose')
    expect(patched.createdAt).toEqual(shelf.createdAt)
  })
})

describe('UserMixin', () => {
  describe('passwords', () => {
    it('stores a hash instead of the password', async () => {
      const [row] = await app.adapter.knex('Librarian').where('id', alice.id)
      expect(row.hash).toMatch(/^\$2[aby]\$10\$/)
      expect(row.password).toBeUndefined()
      expect(alice.password).toBeUndefined()
    })

    it('hides the hash in JSON data', () => {
      const json = alice.$toJson()
      expect(json).not.toHaveProperty('hash')
      expect(json).not.toHaveProperty('password')
      expect(json.email).toBe('alice@example.com')
    })

    it('verifies passwords against the hash', async () => {
      expect(await alice.$verifyPassword('open sesame')).toBe(true)
      expect(await alice.$verifyPassword('Open Sesame')).toBe(false)
    })

    it('respects custom minPasswordLength from createUsers()', async () => {
      const patron = Patron.fromJson({
        username: 'carol',
        password: '1234'
      } as any)
      expect(patron.hash).toMatch(/^\$2[aby]\$10\$/)
      expect(patron.password).toBeUndefined()
      expect(await patron.$verifyPassword('1234')).toBe(true)
      expect(() =>
        Patron.fromJson({ username: 'dave', password: '123' } as any)
      ).toThrow(HttpError)
    })

    it('rejects passwords of less than 8 characters', async () => {
      expect(() =>
        Librarian.fromJson({ email: 'c@example.com', password: '' } as any)
      ).toThrow(HttpError)
      await expect(
        alice.$query().patch({ password: 'seven77' } as any)
      ).rejects.toThrow(HttpError)
      expect(await alice.$verifyPassword('open sesame')).toBe(true)
    })

    it('rejects hashes in the input of users', async () => {
      // A real hash, of the password 'changed it':
      const { hash } = createLibrarian({
        email: 'c@example.com',
        password: 'changed it'
      })
      const message = `Unable to change 'hash', change 'password' instead.`
      expect(() => createLibrarian({ email: 'c@example.com', hash })).toThrow(
        message
      )
      // Also in the graphs and relations of other models:
      const shelf = await Shelf.query().insertAndFetch({
        label: 'Poetry',
        curatorId: alice.id
      })
      for (const write of [
        async () =>
          Shelf.query().insertGraph({
            label: 'Prose',
            curator: { email: 'c@example.com', hash }
          } as any),
        async () =>
          Shelf.query().patchGraph({
            id: shelf.id,
            curator: { id: alice.id, hash }
          } as any),
        async () => shelf.$relatedQuery('curator').patch({ hash } as any)
      ]) {
        await expect(write()).rejects.toThrow(message)
      }
      const stored = (await Librarian.query().findById(alice.id))!
      expect(await stored.$verifyPassword('open sesame')).toBe(true)
      expect(
        await Librarian.query().findOne('email', 'c@example.com')
      ).toBeUndefined()
      await Shelf.query().delete()
    })

    it('creates a new hash when setting a new password', () => {
      const user = createLibrarian({ email: 'c@example.com' })
      user.password = 'one'
      const { hash } = user
      user.password = 'one'
      expect(user.hash).not.toBe(hash)
    })
  })

  it('refuses models that send the hash to clients', async () => {
    class Guest extends UserMixin(Model) {
      static override properties: ModelProperties = {
        username: { type: 'string', required: true },
        hash: { type: 'string', maxLength: 60 }
      }
    }
    const app = createTestApp({ models: { Guest } })
    await expect(app.setup()).rejects.toThrow(
      "Unable to use 'hash' of 'Guest' without `hidden`."
    )
    await destroyTestApp(app)
  })

  it('calls `setup()` of the base class', () => {
    expect(Account.setupClasses).toEqual(['Patron'])
  })
})
