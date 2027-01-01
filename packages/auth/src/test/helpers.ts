import bcrypt from 'bcryptjs'
import { Hono } from 'hono'
import { generateSignedCookie } from 'hono/cookie'
import { createApi, type ControllerDefinition } from '@ditojs/server'
import type { Credential, Credentials } from '../credentials.ts'
import { verifyPassword } from '../passwords.ts'
import {
  createSessions,
  type SessionStore,
  type SessionValue
} from '../sessions.ts'
import {
  defineUserActions,
  type DefineUserActionsOptions
} from '../userActions.ts'
import type { UserSource } from '../users.ts'

export const secrets = ['secret sauce']

interface StoredSession {
  value: SessionValue
  expiresAt: Date | null
}

type StoredCredential = Credential & { source: string; type: string }

// The users, sessions and credentials live in memory, as an ORM would store
// them. The package of the ORM tests them in a database.
export interface TestStore extends SessionStore {
  sessions: Map<string, StoredSession>
  credentials: StoredCredential[]
}

export function createStore(): TestStore {
  const sessions = new Map<string, StoredSession>()
  return {
    sessions,
    credentials: [],

    async find(id) {
      const { value, expiresAt } = sessions.get(id) ?? {}
      return value && expiresAt && expiresAt > new Date()
        ? structuredClone(value)
        : null
    },

    async insert(id, value, expiresAt) {
      sessions.set(id, { value: structuredClone(value), expiresAt })
    },

    async update(id, value, expiresAt) {
      const exists = sessions.has(id)
      if (exists) {
        sessions.set(id, { value: structuredClone(value), expiresAt })
      }
      return exists
    },

    async delete(id) {
      sessions.delete(id)
    }
  }
}

export function createCredentials(
  store: TestStore,
  { name: source }: UserSource<TestUser>
): Credentials {
  const list: Credentials['list'] = async ({ id }, type) =>
    store.credentials.filter(
      credential => (
        credential.source === source &&
        credential.type === type &&
        credential.userId === `${id}`
      )
    )
  const findFirst: Credentials['findFirst'] = async (user, type) => (
    (await list(user, type))[0] ?? null
  )

  return {
    list,
    findFirst,

    findByKey: async (type, key) => (
      store.credentials.find(
        credential => (
          credential.source === source &&
          credential.type === type &&
          credential.key === key
        )
      ) ?? null
    ),

    async insert(user, type, { key = null, name = null, data }) {
      const isTaken = store.credentials.some(
        credential => (
          key !== null &&
          credential.source === source &&
          credential.key === key
        )
      )
      if (isTaken) throw new Error('The key is taken.')
      const credential = {
        id: Number(store.credentials.at(-1)?.id ?? 0) + 1,
        source,
        type,
        userId: `${user.id}`,
        key,
        name,
        data,
        createdAt: new Date(),
        lastUsedAt: null
      }
      store.credentials.push(credential)
      return credential
    },

    async update(id, values) {
      Object.assign(
        store.credentials.find(entry => entry.id === id)!,
        values
      )
    },

    async lockFirst(user, type, callback) {
      const credential = await findFirst(user, type)
      return callback(credential, async values => {
        Object.assign(credential!, values)
      })
    },

    async delete(user, type, id) {
      const credentials = (await list(user, type)).filter(
        credential => id === undefined || `${credential.id}` === id
      )
      store.credentials = store.credentials.filter(
        credential => !credentials.includes(credential)
      )
      return credentials.length
    }
  }
}

export interface TestUser {
  id: number
  username: string
  hash: string | null
  roles: string[]
  lastLogin: Date | null
  toJSON: () => object
}

export function createSource(
  name: string,
  users: TestUser[]
): UserSource<TestUser> {
  return {
    name,
    findById: async id => users.find(user => String(user.id) === id) ?? null,
    findByUsername: async username => (
      users.find(user => user.username === username) ?? null
    ),
    getUsername: user => user.username,
    getHash: user => user.hash,
    getLastLogin: user => user.lastLogin,
    verifyPassword: ({ hash }, password) => verifyPassword(password, hash),
    async setPassword(user, password) {
      user.hash = await hashPassword(password)
    },
    async setLastLogin(user, lastLogin) {
      user.lastLogin = lastLogin
    },
    async setHash(user, hash) {
      user.hash = hash
      return true
    }
  }
}

export async function createUser(
  id: number,
  username: string,
  password: string | null,
  roles = ['admin']
): Promise<TestUser> {
  return {
    id,
    username,
    hash: password ? await hashPassword(password) : null,
    roles,
    lastLogin: null,
    toJSON(this: TestUser) {
      const { hash, toJSON, ...user } = this
      return user
    }
  }
}

const hashPassword = (password: string) => bcrypt.hash(password, 4)

export function setup({
  store,
  source,
  cookieName = 'admin.sess',
  secrets: cookieSecrets = secrets,
  expiresAfter = 24 * 60 * 60 * 1000,
  controllers = [],
  ...options
}: {
  store: TestStore
  source: UserSource<TestUser>
  cookieName?: string
  secrets?: string[]
  expiresAfter?: number | string
  // More controllers of the API, next to the users routes.
  controllers?: ControllerDefinition[]
} & DefineUserActionsOptions<TestUser>) {
  const sessions = createSessions({
    store,
    secrets: cookieSecrets,
    cookieName,
    expiresAfter,
    source
  })
  const credentials = createCredentials(store, source)
  const users = {
    path: 'admins',
    mixins: [
      defineUserActions({
        ...options,
        source,
        credentials,
        secrets: cookieSecrets
      })
    ]
  }
  // The sessions run before the API, as in the app's host.
  const api = new Hono()
  api.use(sessions.middleware)
  api.route('/', createApi({ controllers: [users, ...controllers] }))
  return { api, sessions, credentials }
}

// The value of a cookie as a browser stores it, signed with `secret`.
export async function signCookie(name: string, value: string, secret: string) {
  const cookie = await generateSignedCookie(name, value, `${name}\n${secret}`)
  return cookie.split(';')[0]!.slice(name.length + 1)
}
