import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex
} from './test/tables.ts'
import { eq } from 'drizzle-orm'
import { TOTP } from 'otpauth'
import { Application } from '@ditojs/app'
import { createUsers, type CreateUsersOptions, type Users } from '@ditojs/auth'
import { hashPassword, verifyPassword } from '@ditojs/auth/internal'
import {
  createApi,
  createHono,
  defineController,
  HttpError,
  type ControllerDefinition,
  type CreateApiOptions
} from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import { insertRecord, patchRecord as patchUserRecord } from './records.ts'
import { deleteRecord, patchRecord } from './save.ts'
import type { DrizzleDb } from './types.ts'
import {
  createTestClient,
  drizzle,
  insertRows,
  type TestClient
} from './test/database.ts'

// The password `secret`, as older versions stored it:
const bcryptHash =
  '$2b$04$uddPsxtZYvbfQ/XoaKuQkOAlncblbtzKnvxw1TMlrpIZx/4BJhkJ6'

const usersTable = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  roles: jsonb('roles').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  hash: text('hash'),
  lastLogin: timestamp('last_login', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
})

const sessionsTable = pgTable('sessions', {
  id: text('id').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true })
})

const credentialsTable = pgTable(
  'credentials',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull(),
    userModel: text('user_model').notNull(),
    userId: text('user_id').notNull(),
    key: text('key'),
    name: text('name'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true })
  },
  t => [
    uniqueIndex('credentials_user_model_key').on(t.userModel, t.key),
    // Deleted users delete their credentials by these:
    index('credentials_user_model_user_id').on(t.userModel, t.userId)
  ]
)

const ddl = `
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  roles JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  hash TEXT,
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  expires_at TIMESTAMPTZ
);
CREATE TABLE credentials (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  user_model TEXT NOT NULL,
  user_id TEXT NOT NULL,
  key TEXT,
  name TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  UNIQUE (user_model, key)
);
CREATE INDEX credentials_user_model_user_id
  ON credentials (user_model, user_id);
`

const schema = { usersTable, sessionsTable, credentialsTable }

const AdminUser = defineModel({
  schema,
  table: 'usersTable',
  timestamps: true,
  properties: {
    hash: { hidden: true }
  }
})

const Session = defineModel({
  schema,
  table: 'sessionsTable'
})

const Credential = defineModel({
  schema,
  table: 'credentialsTable'
})

// Another model of the same table, whose records are no users of `AdminUser`:
const Guest = defineModel({ schema, table: 'usersTable' })

describe('Drizzle UsersAdapter with @ditojs/auth', () => {
  let client: TestClient
  let db: DrizzleDb
  let app: Application
  let adapter: DrizzleAdapter
  let users: Users
  let hono: ReturnType<typeof createHono>
  let aliceId: number
  let inactiveId: number
  let invitedId: number
  // The ids that the controller at `named` was asked to resolve:
  const resolvedNames: string[] = []

  const send = async (
    method: string,
    urlPath: string,
    { body, cookie }: { body?: unknown; cookie?: string } = {}
  ) => {
    const res = await hono.fetch(
      new Request(`http://localhost${urlPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    )
    const text = await res.text()
    const setCookie = res.headers.get('set-cookie')
    const nextCookie = setCookie ? setCookie.split(';')[0] : cookie
    return {
      status: res.status,
      cookie: nextCookie,
      setCookie,
      body: text ? JSON.parse(text) : undefined
    }
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)

    adapter = createDrizzleAdapter({
      models: { AdminUser, Session, Credential, Guest },
      database: relations => drizzle({ client, relations })
    })
    app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db

    users = createUsers(AdminUser, {
      find: {
        where: { active: true },
        properties: { id: true, username: true, displayName: true, roles: true }
      },
      secrets: ['session-secret-0123456789abcdef'],
      session: {
        model: Session,
        cookieName: 'admin.sess',
        expiresAfter: '1h',
        secure: false
      },
      credentials: { model: Credential },
      name: 'Dito Test',
      totp: { secret: 'totp-secret-0123456789abcdef0123456789' }
    })

    const aliceHash = await hashPassword('correct-horse-battery')
    const inactiveHash = await hashPassword('inactive-pass')
    const [alice, inactive, invited] = await insertRows(db, usersTable, [
      {
        username: 'alice',
        displayName: 'Alice',
        roles: ['admin'],
        active: true,
        hash: aliceHash
      },
      {
        username: 'bob',
        displayName: 'Bob',
        roles: ['editor'],
        active: false,
        hash: inactiveHash
      },
      {
        username: 'invited',
        displayName: 'Invited',
        roles: [],
        active: true,
        hash: null
      }
    ])
    aliceId = alice.id
    inactiveId = inactive.id
    invitedId = invited.id

    const usersController = defineController({
      path: 'users',
      mixins: [users.defineActions()]
    })

    const protectedController = defineController({
      path: 'secret',
      authorize: 'admin',
      actions: {
        get: context => ({
          ok: true,
          userId: context.user?.id,
          user: context.user
        })
      }
    })

    // Model controllers of users and of others, which authorize the own record:
    const actions = {
      'get :id': { authorize: users.isSelf },
      'patch :id': { authorize: users.isSelf }
    }
    const accountsController = defineModelController({
      path: 'accounts',
      model: AdminUser,
      mixins: [users.defineActions()],
      actions
    })
    const guestsController = defineModelController({
      path: 'guests',
      model: Guest,
      mixins: [users.defineActions()],
      actions
    })

    const namedController = defineModelController({
      path: 'named',
      model: Guest,
      resolveId: ({ id }) => {
        resolvedNames.push(id)
        return id === 'alice' ? aliceId : id
      },
      actions: { 'get :id': { authorize: () => true } }
    })

    hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi({
        users,
        controllers: [
          usersController,
          protectedController,
          accountsController,
          guestsController,
          namedController
        ]
      })
    )
  })

  afterAll(async () => {
    await client.close()
  })

  it('defaults session and credentials to Session and Credential, lets explicit models win, and throws when missing', async () => {
    // Missing defaults throw with a hint (local model keeps AdminUser intact):
    const BareUser = defineModel({
      schema,
      table: 'usersTable',
      properties: { hash: { hidden: true } }
    })
    createDrizzleAdapter({
      models: { BareUser },
      database: () => adapter.db
    })
    expect(() =>
      createUsers(BareUser, {
        secrets: ['session-secret-0123456789abcdef'],
        session: { expiresAfter: '1h' }
      })
    ).toThrow(
      "No model 'Session': add one, or set `session.model` in `createUsers()`."
    )
    expect(() =>
      createUsers(BareUser, {
        secrets: ['session-secret-0123456789abcdef'],
        session: { model: Session, expiresAfter: '1h' },
        credentials: true
      })
    ).toThrow(
      "No model 'Credential': add one, or set `credentials.model` in `createUsers()`."
    )

    // Defaults found on an adapter registering `Session` and `Credential`:
    const defaultUsers = createUsers(AdminUser, {
      secrets: ['session-secret-0123456789abcdef'],
      session: { expiresAfter: '1h', secure: false },
      credentials: true,
      name: 'Dito Test',
      totp: { secret: 'totp-secret-0123456789abcdef' }
    })
    expect(defaultUsers.findByUsername).toBeTypeOf('function')
    const defaultStore = adapter.createSessionStore()
    const sid = `default-sess-${Date.now()}`
    await defaultStore.insert(sid, { ok: true }, new Date(Date.now() + 60_000))
    expect(await defaultStore.find(sid)).toEqual({ ok: true })
    await defaultStore.delete(sid)

    const defaultCreds = adapter.createCredentials(AdminUser)
    const cred = await defaultCreds.insert(
      { id: aliceId },
      'passkey',
      { key: `default-pk-${Date.now()}`, data: { counter: 0 } }
    )
    expect(cred.id).toBeDefined()
    await defaultCreds.delete({ id: aliceId }, 'passkey', `${cred.id}`)

    // Explicit models win over defaults when both are registered:
    const altClient = await createTestClient()
    await altClient.exec(
      ddl +
      `
        CREATE TABLE alt_sessions (
          id TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          expires_at TIMESTAMPTZ
        );
        CREATE TABLE alt_credentials (
          id SERIAL PRIMARY KEY,
          type TEXT NOT NULL,
          user_model TEXT NOT NULL,
          user_id TEXT NOT NULL,
          key TEXT,
          name TEXT,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ,
          last_used_at TIMESTAMPTZ
        );
        `
    )
    try {
      const altSessionsTable = pgTable('alt_sessions', {
        id: text('id').primaryKey(),
        value: jsonb('value').$type<Record<string, unknown>>().notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true })
      })
      const altCredentialsTable = pgTable('alt_credentials', {
        id: serial('id').primaryKey(),
        type: text('type').notNull(),
        userModel: text('user_model').notNull(),
        userId: text('user_id').notNull(),
        key: text('key'),
        name: text('name'),
        data: jsonb('data').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }),
        lastUsedAt: timestamp('last_used_at', { withTimezone: true })
      })
      const altSchema = {
        usersTable,
        sessionsTable,
        altSessionsTable,
        credentialsTable,
        altCredentialsTable
      }
      const AltAdmin = defineModel({
        schema: altSchema,
        table: 'usersTable',
        properties: { hash: { hidden: true } }
      })
      const DefaultSession = defineModel({
        schema: altSchema,
        table: 'sessionsTable'
      })
      const AltSession = defineModel({
        schema: altSchema,
        table: 'altSessionsTable'
      })
      const DefaultCredential = defineModel({
        schema: altSchema,
        table: 'credentialsTable'
      })
      const AltCredential = defineModel({
        schema: altSchema,
        table: 'altCredentialsTable'
      })
      const altAdapter = createDrizzleAdapter({
        models: {
          AltAdmin,
          Session: DefaultSession,
          AltSession,
          Credential: DefaultCredential,
          AltCredential
        },
        database: relations => drizzle({ client: altClient, relations })
      })
      const altApp = new Application({
        config: { log: false },
        adapters: { main: altAdapter }
      })
      await altApp.setup()
      const [row] = await insertRows(altAdapter.db, usersTable, {
        username: 'ada',
        displayName: 'Ada',
        hash: await hashPassword('explicit-wins-pass'),
        roles: ['admin']
      })
      const explicitUsers = createUsers(AltAdmin, {
        secrets: ['session-secret-0123456789abcdef'],
        session: { model: AltSession, expiresAfter: '1h', secure: false },
        credentials: { model: AltCredential },
        name: 'Dito Alt',
        totp: { secret: 'totp-secret-0123456789abcdef' }
      })
      const altHono = createHono({ csrf: false })
      altHono.route(
        '/api',
        createApi({
          adapter: altAdapter,
          users: explicitUsers,
          controllers: [
            defineController({
              path: 'users',
              mixins: [explicitUsers.defineActions()]
            })
          ]
        })
      )
      const loginRes = await altHono.request('/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'ada',
          password: 'explicit-wins-pass'
        })
      })
      expect(loginRes.status).toBe(200)
      expect(await altAdapter.db.select().from(altSessionsTable)).toHaveLength(
        1
      )
      expect(await altAdapter.db.select().from(sessionsTable)).toHaveLength(0)

      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]
      const setupRes = await altHono.request('/api/users/totp', {
        method: 'POST',
        headers: { cookie }
      })
      const { secret } = await setupRes.json()
      const confirmRes = await altHono.request('/api/users/totp-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ code: new TOTP({ secret }).generate() })
      })
      expect(confirmRes.status).toBe(200)
      expect(
        await altAdapter.db.select().from(altCredentialsTable)
      ).toHaveLength(1)
      expect(await altAdapter.db.select().from(credentialsTable)).toHaveLength(
        0
      )
      expect(row.id).toBeDefined()
    } finally {
      await altClient.close()
    }
  })

  it('resolves `self` to the logged-in user in their model controller', async () => {
    const { cookie } = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    const patched = await send('PATCH', '/api/accounts/self', {
      cookie,
      body: { displayName: 'Alice A.' }
    })
    expect(patched.status).toBe(200)
    expect(patched.body.id).toBe(aliceId)
    expect(patched.body.displayName).toBe('Alice A.')
    await send('PATCH', '/api/accounts/self', {
      cookie,
      body: { displayName: 'Alice' }
    })
  })

  it('responds with 401 for `self` without a login', async () => {
    expect(
      (
        await send('PATCH', '/api/accounts/self', {
          body: { displayName: 'Nobody' }
        })
      ).status
    ).toBe(401)
  })

  it('authorizes only the own record with `isSelf`', async () => {
    const { cookie } = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    expect((await send('GET', `/api/accounts/${aliceId}`, { cookie })).status)
      .toBe(200)
    expect(
      (await send('GET', `/api/accounts/${invitedId}`, { cookie })).status
    ).toBe(403)
    expect(
      (
        await send('PATCH', `/api/accounts/${invitedId}`, {
          cookie,
          body: { displayName: 'Hijacked' }
        })
      ).status
    ).toBe(403)
  })

  it('resolves the id of a record once per request', async () => {
    const { status, body } = await send('GET', '/api/named/alice')
    expect(status).toBe(200)
    expect(body.id).toBe(aliceId)
    expect(resolvedNames).toStrictEqual(['alice'])
  })

  it('leaves `self` and the records of other models alone', async () => {
    const { cookie } = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    expect(
      (await send('GET', `/api/guests/${aliceId}`, { cookie })).status
    ).toBe(403)
    expect(
      (
        await send('PATCH', '/api/guests/self', {
          cookie,
          body: { displayName: 'Eve' }
        })
      ).status
    ).toBe(400)
  })

  it('logs in, strips hidden hash from JSON, enforces find shape, and logs out', async () => {
    // Unauthenticated request is rejected:
    const unauth = await send('GET', '/api/secret')
    expect(unauth.status).toBe(401)

    // Inactive user is excluded by `find.where`:
    const inactiveLogin = await send('POST', '/api/users/login', {
      body: { username: 'bob', password: 'inactive-pass' }
    })
    expect(inactiveLogin.status).toBe(401)

    // Invited user (null hash) fails cleanly:
    const invitedLogin = await send('POST', '/api/users/login', {
      body: { username: 'invited', password: 'any-password' }
    })
    expect(invitedLogin.status).toBe(401)

    // Wrong password fails:
    const badPass = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'wrong-password' }
    })
    expect(badPass.status).toBe(401)

    // Valid login succeeds, sets cookie, omits `hash` and omitted `lastLogin`:
    const loginRes = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    expect(loginRes.status).toBe(200)
    expect(loginRes.cookie?.startsWith('admin.sess=')).toBeTruthy()
    expect(loginRes.body.user.id).toBe(aliceId)
    expect(loginRes.body.user.displayName).toBe('Alice')
    expect('hash' in loginRes.body.user).toBe(false)
    expect('lastLogin' in loginRes.body.user).toBe(false)

    // Authenticated request works and still strips `hash` in JSON:
    const secretRes = await send('GET', '/api/secret', {
      cookie: loginRes.cookie
    })
    expect(secretRes.status).toBe(200)
    expect(secretRes.body.userId).toBe(aliceId)
    expect('hash' in secretRes.body.user).toBe(false)

    // GET /api/users/self returns the authenticated user without `hash`:
    const selfRes = await send('GET', '/api/users/self', {
      cookie: loginRes.cookie
    })
    expect(selfRes.status).toBe(200)
    expect(selfRes.body.username).toBe('alice')
    expect('hash' in selfRes.body).toBe(false)

    // Logout ends the session:
    const logoutRes = await send('POST', '/api/users/logout', {
      cookie: loginRes.cookie
    })
    expect(logoutRes.status).toBe(204)

    const afterLogout = await send('GET', '/api/secret', {
      cookie: loginRes.cookie
    })
    expect(afterLogout.status).toBe(401)
  })

  it('invalidates existing sessions on setPassword() and rejects non-coercible inputs', async () => {
    // Changing password via HTTP keeps the caller's session alive while
    // invalidating other sessions of the same user:
    const sessionA = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    expect(sessionA.status).toBe(200)
    const sessionB = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'correct-horse-battery' }
    })
    expect(sessionB.status).toBe(200)

    const changeRes = await send('POST', '/api/users/password', {
      cookie: sessionA.cookie,
      body: { password: 'new-strong-password' }
    })
    expect(changeRes.status).toBe(204)

    // Caller's sessionA stays valid; sessionB is invalidated:
    expect(
      (await send('GET', '/api/secret', { cookie: sessionA.cookie })).status
    ).toBe(200)
    expect(
      (await send('GET', '/api/secret', { cookie: sessionB.cookie })).status
    ).toBe(401)

    // Tampered non-numeric id resolves to null cleanly:
    expect(await users.findById('not-a-number')).toBe(null)
    expect(await users.findById(`${inactiveId}`)).toBe(null)

    // JSON.stringify(user) must not strip `hash` from the live user object:
    const alice = (await users.findById(`${aliceId}`))!
    const serialized = JSON.parse(JSON.stringify(alice))
    expect('hash' in serialized).toBe(false)
    expect(typeof alice.hash).toBe('string')

    // Expired sessions are rejected by SessionStore.find():
    const store = adapter.createSessionStore(Session)
    await store.insert('expired-sid', { foo: 1 }, new Date(Date.now() - 10_000))
    expect(await store.find('expired-sid')).toBe(null)
    expect(
      await store.update(
        'missing-sid',
        { foo: 2 },
        new Date(Date.now() + 10_000)
      )
    ).toBe(false)
  })

  it('runs full TOTP enrollment, login challenge, lockFirst(), and credential CRUD', async () => {
    const loginRes = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'new-strong-password' }
    })
    expect(loginRes.status).toBe(200)
    const cookie = loginRes.cookie!

    // 1. Start TOTP enrollment (access is freshly confirmed from login):
    const setupRes = await send('POST', '/api/users/totp', { cookie })
    expect(setupRes.status).toBe(200)
    const { secret } = setupRes.body
    expect(typeof secret).toBe('string')

    // 2. Confirm with a valid TOTP token:
    const totp = new TOTP({ issuer: 'Dito Test', secret })
    const confirmRes = await send('POST', '/api/users/totp-confirm', {
      cookie,
      body: { code: totp.generate() }
    })
    expect(confirmRes.status).toBe(200)
    expect(confirmRes.body.backupCodes.length).toBe(10)
    const backupCode: string = confirmRes.body.backupCodes[0]

    // 3. New login now requires a 2FA code:
    const step1 = await send('POST', '/api/users/login', {
      body: { username: 'alice', password: 'new-strong-password' }
    })
    expect(step1.status).toBe(200)
    expect(step1.body.codeRequired).toBe(true)

    // Wrong code fails and increments failure counter inside `lockFirst()`:
    const badCode = await send('POST', '/api/users/login-code', {
      cookie: step1.cookie,
      body: { code: '000000' }
    })
    expect(badCode.status).toBe(401)

    // Backup code completes login (cannot reuse same TOTP step within 30s):
    const step2 = await send('POST', '/api/users/login-code', {
      cookie: step1.cookie,
      body: { code: backupCode }
    })
    expect(step2.status).toBe(200)
    expect(step2.body.user.id).toBe(aliceId)

    // 4. Direct Credentials operations (`list`, `findByKey`, `delete` invalid
    // id & valid id):
    const creds = adapter.createCredentials(AdminUser, Credential)
    const invited = { id: invitedId }
    const inserted = await creds.insert(invited, 'passkey', {
      key: 'pk-1',
      name: 'MacBook',
      data: { counter: 1 }
    })
    expect((await creds.list(invited, 'passkey')).length).toBe(1)
    expect((await creds.findByKey('passkey', 'pk-1'))?.id).toBe(inserted.id)
    expect(await creds.delete(invited, 'passkey', 'not-an-int' as any)).toBe(0)
    expect(
      await creds.delete(invited, 'passkey', `${inserted.id}` as any)
    ).toBe(1)
    expect(await creds.findFirst(invited, 'passkey')).toBe(null)
  })

  it('updates credentials, locks the first one and deletes them all', async () => {
    const credentials = adapter.createCredentials(AdminUser, Credential)
    const user = { id: invitedId }
    expect(await credentials.findByKey('passkey', 'pk-none')).toBe(null)
    await credentials.lockFirst(user, 'totp', async (credential, update) => {
      expect(credential).toBe(null)
      await expect(update({ data: {} })).rejects.toThrow(
        'Unable to update missing credential.'
      )
    })
    const inserted = await credentials.insert(user, 'totp', {
      data: { failures: 0 }
    })
    expect(inserted).toMatchObject({ key: null, name: null })
    await credentials.update(inserted.id, { data: { failures: 1 } })
    await credentials.lockFirst(user, 'totp', async (credential, update) => {
      expect(credential?.data).toStrictEqual({ failures: 1 })
      await update({ data: { failures: 2 } })
    })
    expect((await credentials.findFirst(user, 'totp'))?.data).toStrictEqual({
      failures: 2
    })
    await credentials.insert(user, 'totp', { data: {} })
    expect(await credentials.delete(user, 'totp')).toBe(2)
    expect(await credentials.list(user, 'totp')).toStrictEqual([])
  })

  it('deletes the credentials of users along with them', async () => {
    const credentials = adapter.createCredentials(AdminUser, Credential)
    const deleted = { id: inactiveId }
    const kept = { id: invitedId }
    await credentials.insert(deleted, 'passkey', { key: 'pk-2', data: {} })
    await credentials.insert(kept, 'passkey', { key: 'pk-3', data: {} })

    await deleteRecord(adapter, db, AdminUser, inactiveId)

    expect(await credentials.list(deleted, 'passkey')).toStrictEqual([])
    expect((await credentials.list(kept, 'passkey')).length).toBe(1)
  })

  it('keeps the credentials of users whose deletion is rolled back', async () => {
    const credentials = adapter.createCredentials(AdminUser, Credential)
    const user = { id: invitedId }
    const stored = await credentials.list(user, 'passkey')
    expect(stored.length).toBe(1)

    await expect(
      db.transaction(async (transaction: DrizzleDb) => {
        await deleteRecord(adapter, transaction, AdminUser, invitedId)
        throw new Error('Rolled back')
      })
    ).rejects.toThrow('Rolled back')

    expect(await users.findById(`${invitedId}`)).not.toBe(null)
    expect(await credentials.list(user, 'passkey')).toStrictEqual(stored)
  })

  it('reads and writes users inside the request transaction and rolls back on throw', async () => {
    const outerDbCalls: string[] = []
    const spyOuterDb = async <T>(fn: () => Promise<T>): Promise<T> => {
      const origSelect = db.select.bind(db)
      const origUpdate = db.update.bind(db)
      const selectSpy = vi.spyOn(db, 'select').mockImplementation(((
        ...args: any[]
      ) => {
        outerDbCalls.push('select')
        return (origSelect as any)(...args)
      }) as any)
      const updateSpy = vi.spyOn(db, 'update').mockImplementation(((
        ...args: any[]
      ) => {
        outerDbCalls.push('update')
        return (origUpdate as any)(...args)
      }) as any)
      try {
        return await fn()
      } finally {
        selectSpy.mockRestore()
        updateSpy.mockRestore()
      }
    }

    const txController = defineController({
      path: 'tx-users',
      authorize: true,
      actions: {
        'post register': {
          transacted: true,
          async handler({ data }: any) {
            return spyOuterDb(async () => {
              const id = await insertRecord(AdminUser, {
                username: data.username,
                displayName: data.displayName
              })
              const created = await users.findById(`${id}`)
              expect(created).not.toBeNull()
              await users.setPassword(created!, data.password)
              await users.login(created!)
              return { id }
            })
          }
        },
        'post patch-password': {
          transacted: true,
          async handler({ data }: any) {
            return spyOuterDb(async () => {
              await patchUserRecord(AdminUser, data.id, {
                displayName: data.displayName
              })
              const found = await users.findById(`${data.id}`)
              expect(found).not.toBeNull()
              await users.setPassword(found!, data.password)
              return { id: data.id }
            })
          }
        },
        'post rollback-password': {
          transacted: true,
          async handler({ data }: any) {
            return spyOuterDb(async () => {
              const found = await users.findById(`${data.id}`)
              await users.setPassword(found!, data.password)
              throw new HttpError(409, 'abort')
            })
          }
        }
      }
    })

    const txHono = createHono({ csrf: false })
    txHono.route(
      '/api',
      createApi({
        adapter,
        users,
        controllers: [
          defineController({ path: 'users', mixins: [users.defineActions()] }),
          txController
        ]
      })
    )

    const txSend = async (
      method: string,
      urlPath: string,
      { body, cookie }: { body?: unknown; cookie?: string } = {}
    ) => {
      const res = await txHono.fetch(
        new Request(`http://localhost${urlPath}`, {
          method,
          headers: {
            ...(
              body !== undefined ? { 'Content-Type': 'application/json' } : {}
            ),
            ...(cookie ? { Cookie: cookie } : {})
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        })
      )
      const text = await res.text()
      const setCookie = res.headers.get('set-cookie')
      return {
        status: res.status,
        cookie: setCookie ? setCookie.split(';')[0] : cookie,
        body: text ? JSON.parse(text) : undefined
      }
    }

    // 1. Transacted insert + findById + setPassword + login all use tx:
    outerDbCalls.length = 0
    const registered = await txSend('POST', '/api/tx-users/register', {
      body: {
        username: 'tx-carol',
        displayName: 'Carol',
        password: 'carol-password-1'
      }
    })
    expect(registered.status).toBe(200)
    expect(outerDbCalls).toEqual([])
    const carolId = registered.body.id
    expect(
      (await txSend('GET', '/api/users/self', { cookie: registered.cookie }))
        .body.username
    ).toBe('tx-carol')
    expect(
      (
        await txSend('POST', '/api/users/login', {
          body: { username: 'tx-carol', password: 'carol-password-1' }
        })
      ).status
    ).toBe(200)

    // 2. Transacted patch + findById + setPassword all use tx:
    outerDbCalls.length = 0
    const patched = await txSend('POST', '/api/tx-users/patch-password', {
      body: {
        id: carolId,
        displayName: 'Carol B.',
        password: 'carol-password-2'
      }
    })
    expect(patched.status).toBe(200)
    expect(outerDbCalls).toEqual([])
    expect(
      (
        await txSend('POST', '/api/users/login', {
          body: { username: 'tx-carol', password: 'carol-password-2' }
        })
      ).status
    ).toBe(200)

    // 3. Throwing inside the transaction rolls back setPassword:
    outerDbCalls.length = 0
    const aborted = await txSend('POST', '/api/tx-users/rollback-password', {
      body: { id: carolId, password: 'carol-password-aborted' }
    })
    expect(aborted.status).toBe(409)
    expect(outerDbCalls).toEqual([])
    expect(
      (
        await txSend('POST', '/api/users/login', {
          body: { username: 'tx-carol', password: 'carol-password-aborted' }
        })
      ).status
    ).toBe(401)
    expect(
      (
        await txSend('POST', '/api/users/login', {
          body: { username: 'tx-carol', password: 'carol-password-2' }
        })
      ).status
    ).toBe(200)

    await deleteRecord(adapter, db, AdminUser, carolId)
  })

  it('limits wrong passwords, also those of `verifyLogin()` in actions of the app', async () => {
    const right = 'erin-password'
    const [erin] = await insertRows(db, usersTable, {
      username: 'erin',
      displayName: 'Erin',
      active: true,
      hash: await hashPassword(right)
    })
    const unlimited = createUsers(AdminUser, {
      secrets: ['session-secret-0123456789abcdef'],
      session: { model: Session, expiresAfter: '1h' },
      limitLogins: false
    })
    const limitedHono = createHono({ csrf: false, proxy: true })
    limitedHono.route(
      '/',
      createApi({
        users,
        controllers: [
          defineController({
            path: 'users',
            mixins: [users.defineActions()],
            actions: {
              'post sign-in': {
                authorize: true,
                handler: async ({ data: { username, password } }) => ({
                  id: (await users.verifyLogin(username, password))?.id ?? null
                })
              },
              'post unlimited': {
                authorize: true,
                handler: async ({ data: { username, password } }) => ({
                  id: (
                    (await unlimited.verifyLogin(username, password))?.id ??
                    null
                  )
                })
              }
            }
          })
        ]
      })
    )
    const post = async (action: string, address: string, password: string) => {
      const response = await limitedHono.request(`/users/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': address
        },
        body: JSON.stringify({ username: 'erin', password })
      })
      return {
        status: response.status,
        retryAfter: response.headers.get('Retry-After'),
        data: await response.json()
      }
    }
    for (let i = 0; i < 3; i++) {
      expect((await post('login', '203.0.113.1', 'wrong')).status).toBe(401)
    }
    for (let i = 0; i < 2; i++) {
      expect(await post('sign-in', '203.0.113.1', 'wrong')).toMatchObject({
        status: 200,
        data: { id: null }
      })
    }
    for (const action of ['login', 'sign-in']) {
      expect(await post(action, '203.0.113.1', right)).toMatchObject({
        status: 429,
        retryAfter: '60',
        data: { message: 'Too many attempts' }
      })
      expect((await post(action, '203.0.113.2', right)).status).toBe(200)
    }
    expect(await post('unlimited', '203.0.113.1', right)).toMatchObject({
      status: 200,
      data: { id: erin.id }
    })
    await deleteRecord(adapter, db, AdminUser, erin.id)
  })

  it('ignores c.var.database from another adapter in createUserSource()', async () => {
    const [dana] = await insertRows(db, usersTable, {
      username: 'dana',
      displayName: 'Dana',
      roles: ['admin'],
      active: true,
      hash: await hashPassword('dana-cross-adapter')
    })
    const otherClient = await createTestClient()
    let otherApp: Application | undefined
    try {
      await otherClient.exec(
        'CREATE TABLE notes (id SERIAL PRIMARY KEY, title TEXT NOT NULL)'
      )
      const notesTable = pgTable('notes', {
        id: serial('id').primaryKey(),
        title: text('title').notNull()
      })
      const Note = defineModel({ schema: { notesTable }, table: 'notesTable' })
      const otherAdapter = createDrizzleAdapter({
        models: { Note },
        database: relations => drizzle({ client: otherClient, relations }),
        deleteExpiredRecordsEvery: false
      })
      otherApp = new Application({
        config: { log: false },
        adapters: { other: otherAdapter }
      })
      await otherApp.start()

      const loginRes = await send('POST', '/api/users/login', {
        body: { username: 'dana', password: 'dana-cross-adapter' }
      })
      expect(loginRes.status).toBe(200)

      const otherHono = createHono({ csrf: false })
      otherHono.route(
        '/other',
        createApi({
          users,
          controllers: [
            defineModelController({
              model: Note,
              path: 'notes',
              authorize: 'admin',
              actions: {
                'get': ({ user }) => ({ id: user!.id, user }),
                'post check': async () => {
                  const verified = await users.verifyLogin(
                    'dana',
                    'dana-cross-adapter'
                  )
                  return { id: verified?.id }
                }
              }
            })
          ]
        })
      )

      const getRes = await otherHono.fetch(
        new Request('http://localhost/other/notes', {
          headers: { Cookie: loginRes.cookie! }
        })
      )
      expect(getRes.status).toBe(200)
      expect(await getRes.json()).toMatchObject({
        id: dana.id,
        user: { username: 'dana' }
      })

      const postRes = await otherHono.fetch(
        new Request('http://localhost/other/notes/check', {
          method: 'POST',
          headers: { Cookie: loginRes.cookie! }
        })
      )
      expect(postRes.status).toBe(200)
      expect(await postRes.json()).toEqual({ id: dana.id })
    } finally {
      if (otherApp?.isRunning) await otherApp.stop()
      await otherClient.close()
      await deleteRecord(adapter, db, AdminUser, dana.id)
    }
  })
})

describe('Drizzle models of users without createUsers()', () => {
  // A model of users that no `createUsers()` ever sees:
  const Member = defineModel({
    schema,
    table: 'usersTable',
    properties: { hash: { hidden: true } }
  })

  let client: TestClient
  let adapter: DrizzleAdapter

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: { Member, Credential },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
  })

  afterAll(async () => {
    await client.close()
  })

  it('refuses a credential model without the columns of its users', () => {
    const LocalMember = defineModel({ schema, table: 'usersTable' })
    const Credential = defineModel({ schema, table: 'sessionsTable' })
    const other = createDrizzleAdapter({
      models: { Member: LocalMember, Credential },
      database: relations => drizzle({ client, relations })
    })
    expect(() => other.createCredentials(LocalMember, Credential)).toThrow(
      `The credential model 'Credential' needs the columns 'userModel' ` +
      `and 'userId'.`
    )
  })

  it('sets passwords of users without timestamps', async () => {
    const source = adapter.createUserSource(Member)
    const [member] = await insertRows(adapter.db, usersTable, {
      username: 'erin',
      displayName: 'Erin'
    })
    await source.setPassword(member, 'a-long-passphrase')
    const stored = await source.findById(`${member.id}`)
    expect(await source.verifyPassword(stored!, 'a-long-passphrase')).toBe(
      true
    )
    expect(stored!.updatedAt).toBe(null)
  })

  it('keeps passwords that changed meanwhile', async () => {
    const source = adapter.createUserSource(Member)
    await insertRows(adapter.db, usersTable, {
      username: 'gina',
      displayName: 'Gina',
      hash: bcryptHash
    })
    const [user, other] = [
      await source.findByUsername('gina'),
      await source.findByUsername('gina')
    ]
    await source.setPassword(other!, 'a-long-passphrase')
    expect(await source.setHash!(user!, await hashPassword('secret'))).toBe(
      false
    )
    expect(user!.hash).toBe(bcryptHash)
    expect((await source.findByUsername('gina'))!.hash).toBe(other!.hash)
  })

  it('refuses to store credentials without a credential model', () => {
    const { db } = adapter
    const LocalMember = defineModel({ schema, table: 'usersTable' })
    const withoutCredentials = createDrizzleAdapter({
      models: { Member: LocalMember },
      database: () => db
    })
    expect(() =>
      withoutCredentials.createCredentials(LocalMember, undefined)
    ).toThrow(
      "No model 'Credential': add one, or set `credentials.model` in `createUsers()`."
    )
  })
})

describe('confirmed access to the users of model controllers', () => {
  // The desks of a publisher, with the editors that log in:
  const desksTable = pgTable('desks', {
    id: serial('id').primaryKey(),
    name: text('name').notNull()
  })
  const editorsTable = pgTable('editors', {
    id: serial('id').primaryKey(),
    username: text('username').notNull().unique(),
    name: text('name'),
    roles: jsonb('roles').$type<string[]>(),
    activeUntil: timestamp('active_until', { withTimezone: true }),
    hash: text('hash'),
    lastLogin: timestamp('last_login', { withTimezone: true }),
    deskId: integer('desk_id').references(() => desksTable.id)
  })
  // Other users, who never log in here, and whose hashes aren't hidden:
  const reviewersTable = pgTable('reviewers', {
    id: serial('id').primaryKey(),
    username: text('username').notNull().unique(),
    hash: text('hash'),
    lastLogin: timestamp('last_login', { withTimezone: true }),
    deskId: integer('desk_id').references(() => desksTable.id)
  })
  const schema = { desksTable, editorsTable, reviewersTable, sessionsTable }

  const Editor = defineModel({
    schema,
    table: 'editorsTable',
    properties: {
      hash: { hidden: true }
    }
  })
  const Reviewer = defineModel({
    schema,
    table: 'reviewersTable',
    properties: { hash: { hidden: true } }
  })
  const Session = defineModel({ schema, table: 'sessionsTable' })
  const Desk = defineModel({
    schema,
    table: 'desksTable',
    relations: r => ({
      editors: r.many.editorsTable({
        from: r.desksTable.id,
        to: r.editorsTable.deskId
      }),
      reviewers: r.many.reviewersTable({
        from: r.desksTable.id,
        to: r.reviewersTable.deskId
      })
    }),
    ownedRelations: ['editors', 'reviewers']
  })

  let client: TestClient
  let adapter: DrizzleAdapter
  let db: DrizzleDb
  let hash: string
  let ada: { id: number }
  let bob: { id: number }
  let cleo: { id: number }
  let rita: { id: number }
  let desk: { id: number }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(`
      CREATE TABLE desks (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE editors (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT,
        roles JSONB,
        active_until TIMESTAMPTZ,
        hash TEXT,
        last_login TIMESTAMPTZ,
        desk_id INTEGER REFERENCES desks(id)
      );
      CREATE TABLE reviewers (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        hash TEXT,
        last_login TIMESTAMPTZ,
        desk_id INTEGER REFERENCES desks(id)
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        expires_at TIMESTAMPTZ
      );
    `)
    adapter = createDrizzleAdapter({
      models: { Editor, Reviewer, Session, Desk },
      database: relations => drizzle({ client, relations })
    })
    const app = new Application({
      config: { log: false, app: { keys: ['test-signing-key'] } },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db
    // The reviewers are users of a model of their own:
    adapter.createUserSource(Reviewer)
    hash = await hashPassword('open sesame')
  })

  beforeEach(async () => {
    for (const table of [editorsTable, reviewersTable, desksTable]) {
      await db.delete(table)
    }
    ;[desk] = await insertRows(db, desksTable, { name: 'Fiction' })
    ;[ada, bob, cleo] = await insertRows(db, editorsTable, [
      { username: 'ada', hash },
      { username: 'bob', hash },
      { username: 'cleo', hash, deskId: desk.id }
    ])
    ;[rita] = await insertRows(db, reviewersTable, {
      username: 'rita',
      hash,
      deskId: desk.id
    })
  })

  afterAll(() => client.close())

  // An API with the model controllers of all users, and requests to it that
  // keep its cookie. The editors can come from another source than its adapter:
  const createClient = ({
    confirmedAccess,
    hasUsers = true,
    adapter: apiAdapter = adapter,
    usersAdapter,
    properties,
    controllers = []
  }: {
    confirmedAccess?: CreateUsersOptions['confirmedAccess']
    hasUsers?: boolean
    adapter?: DrizzleAdapter
    usersAdapter?: DrizzleAdapter
    properties?: { username?: string; hash?: string; lastLogin?: string }
    controllers?: ControllerDefinition[]
  } = {}) => {
    const {
      Editor: EditorModel,
      Reviewer: ReviewerModel,
      Session: SessionModel,
      Desk: DeskModel
    } = apiAdapter.models
    const previousAdapter = EditorModel.adapter
    if (usersAdapter) {
      EditorModel.adapter = usersAdapter
    }
    let editors: Users
    try {
      editors = createUsers(EditorModel, {
        secrets: ['session-secret-0123456789abcdef'],
        session: { model: SessionModel, expiresAfter: '1h', secure: false },
        confirmedAccess,
        properties
      })
    } finally {
      EditorModel.adapter = previousAdapter
    }
    const actions = {
      'post': true,
      'get :id': true,
      'patch :id': true
    } as const
    const options: CreateApiOptions = {
      controllers: [
        defineController({
          path: 'account',
          mixins: [editors.defineActions()]
        }),
        defineModelController({
          path: 'editors',
          model: EditorModel,
          authorize: true,
          actions
        }),
        defineModelController({
          path: 'reviewers',
          model: ReviewerModel,
          authorize: true,
          actions
        }),
        defineModelController({
          path: 'desks',
          model: DeskModel,
          authorize: true,
          graph: true,
          find: { with: { editors: true, reviewers: true } },
          actions
        }),
        ...controllers
      ]
    }
    const hono = createHono({ csrf: false })
    hono.route(
      '/api',
      createApi(hasUsers ? { ...options, users: editors } : options)
    )
    let cookie: string | undefined
    return async (method: string, path: string, body?: unknown) => {
      const response = await hono.request(`/api/${path}`, {
        method,
        headers: {
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...(cookie && { Cookie: cookie })
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      const text = await response.text()
      return { status: response.status, data: text ? JSON.parse(text) : null }
    }
  }

  type Request = ReturnType<typeof createClient>

  const login = (request: Request) =>
    request('POST', 'account/login', {
      username: 'ada',
      password: 'open sesame'
    })

  const getEditor = async ({ id }: { id: number }) => {
    const [editor] = await db
      .select()
      .from(editorsTable)
      .where(eq(editorsTable.id, id))
    return editor
  }

  const getReviewers = () =>
    db.select().from(reviewersTable).orderBy(reviewersTable.username)

  const confirmationRequired = {
    status: 403,
    data: { confirmationRequired: true }
  }

  it('is needed for changed usernames', async () => {
    const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
    expect((await login(request)).status).toBe(200)
    const patch = (body: object, { id } = bob) =>
      request('PATCH', `editors/${id}`, body)
    expect(await patch({ username: 'bo' })).toMatchObject(confirmationRequired)
    expect(await patch({ username: 'ad' }, ada)).toMatchObject(
      confirmationRequired
    )
    // Hidden hashes are left out, as all hidden properties:
    expect(
      (await patch({ username: 'bob', name: 'Bob', hash: 'x' })).status
    ).toBe(200)
    expect(await getEditor(bob)).toMatchObject({
      username: 'bob',
      name: 'Bob',
      hash
    })
  })

  it('lasts after a login', async () => {
    const request = createClient()
    await login(request)
    expect(
      (await request('PATCH', `editors/${bob.id}`, { username: 'bo' })).status
    ).toBe(200)
  })

  it('is needed without a login too', async () => {
    const request = createClient()
    const patch = async (path: string, body: object) =>
      (await request('PATCH', path, body)).status
    expect(await patch(`editors/${bob.id}`, { username: 'bo' })).toBe(401)
    expect(await patch(`reviewers/${rita.id}`, { username: 'ria' })).toBe(401)
    expect(await patch(`editors/${bob.id}`, { name: 'Bob' })).toBe(200)
  })

  it('is needed for all users when the model of the login is unknown', async () => {
    // A source of users that hands out copies of the records it loads:
    const usersAdapter: DrizzleAdapter = Object.create(adapter)
    usersAdapter.createUserSource = (model, find) => {
      const source = adapter.createUserSource(model, find)
      return {
        ...source,
        async findById(id) {
          const user = await source.findById(id)
          return user && { ...user }
        }
      }
    }
    const request = createClient({
      confirmedAccess: { expiresAfter: 0 },
      usersAdapter
    })
    expect((await login(request)).status).toBe(200)
    expect(
      await request('PATCH', `editors/${bob.id}`, { username: 'bo' })
    ).toMatchObject(confirmationRequired)
    expect(
      await request('PATCH', `reviewers/${rita.id}`, { username: 'ria' })
    ).toMatchObject(confirmationRequired)
    expect(
      (await request('PATCH', `editors/${bob.id}`, { name: 'Bob' })).status
    ).toBe(200)
    expect(await getEditor(bob)).toMatchObject({ username: 'bob', name: 'Bob' })
  })

  it('is needed for the username that createUsers() names', async () => {
    // Editors that log in by their names:
    const request = createClient({ properties: { username: 'name' } })
    const patch = async (body: object) =>
      (await request('PATCH', `editors/${bob.id}`, body)).status
    expect(await patch({ name: 'Bo' })).toBe(401)
    expect(await patch({ username: 'bo' })).toBe(200)
    expect(await getEditor(bob)).toMatchObject({ username: 'bo', name: null })
  })

  it('is refused in APIs without sessions', async () => {
    const request = createClient({ hasUsers: false })
    const patch = async (body: object) =>
      (await request('PATCH', `editors/${bob.id}`, body)).status
    expect(await patch({ username: 'bo' })).toBe(401)
    expect(await patch({ name: 'Bob' })).toBe(200)
    expect(await getEditor(bob)).toMatchObject({ username: 'bob', name: 'Bob' })
  })

  it('is needed for changed roles, and for new users with roles', async () => {
    const roles = ['author']
    await db
      .update(editorsTable)
      .set({ roles })
      .where(eq(editorsTable.id, cleo.id))
    const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
    await login(request)
    const patch = (body: object) => request('PATCH', `editors/${cleo.id}`, body)
    const patchDesk = (editor: object) =>
      request('PATCH', `desks/${desk.id}`, { editors: [editor] })
    const post = (body: object) => request('POST', 'editors', body)
    for (const changed of [['author', 'editor'], [], null]) {
      expect(await patch({ roles: changed })).toMatchObject(
        confirmationRequired
      )
      expect(
        await patchDesk({ id: cleo.id, roles: changed })
      ).toMatchObject(confirmationRequired)
    }
    expect((await patch({ roles, name: 'Cleo' })).status).toBe(200)
    expect(await getEditor(cleo)).toMatchObject({ roles, name: 'Cleo' })
    for (const save of [post, patchDesk]) {
      expect(await save({ username: 'eve', roles })).toMatchObject(
        confirmationRequired
      )
    }
    expect((await post({ username: 'eve', roles: [] })).status).toBe(201)
  })

  it('is needed for the properties in `propertyChanges`', async () => {
    const activeUntil = new Date('2027-06-01T10:00:00Z')
    await db
      .update(editorsTable)
      .set({ activeUntil })
      .where(eq(editorsTable.id, bob.id))
    const request = createClient({
      confirmedAccess: {
        expiresAfter: 0,
        propertyChanges: ['name', 'activeUntil']
      }
    })
    await login(request)
    const patch = (body: object) => request('PATCH', `editors/${bob.id}`, body)
    expect(await patch({ name: 'Bob' })).toMatchObject(confirmationRequired)
    expect(
      await patch({ activeUntil: '2028-06-01T10:00:00.000Z' })
    ).toMatchObject(confirmationRequired)
    // Forms send all properties, also unchanged ones:
    expect((await patch({ name: null, activeUntil })).status).toBe(200)
    expect(
      (await request('POST', 'editors', { username: 'eve', name: 'E' })).status
    ).toBe(201)
    expect(() =>
      createClient({ confirmedAccess: { propertyChanges: ['missing'] } })
    ).toThrow(
      `Unknown property 'missing' on user model 'Editor'.`
    )
  })

  it('is needed for existing users in graphs', async () => {
    const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
    await login(request)
    const patch = (editor: object) =>
      request('PATCH', `desks/${desk.id}`, { editors: [editor] })
    expect(await patch({ id: cleo.id, username: 'cleopatra' })).toMatchObject(
      confirmationRequired
    )
    expect((await getEditor(cleo)).username).toBe('cleo')
    expect((await patch({ id: cleo.id, username: 'cleo' })).status).toBe(200)
    // New users don't need it:
    expect((await patch({ username: 'dora' })).status).toBe(200)
    expect((await request('POST', 'editors', { username: 'emi' })).status).toBe(
      201
    )
  })

  it('only counts for related users that are saved', async () => {
    const request = createClient({
      confirmedAccess: { expiresAfter: 0 },
      controllers: [
        defineModelController({
          path: 'plain-desks',
          model: Desk,
          authorize: true,
          actions: { 'patch :id': true }
        })
      ]
    })
    await login(request)
    const patch = (username: string) =>
      request('PATCH', `plain-desks/${desk.id}`, {
        name: 'Fiction',
        editors: [{ id: cleo.id, username }]
      })
    const response = await patch('guess')
    expect(response.status).not.toBe(403)
    expect(await patch('cleo')).toEqual(response)
    expect((await getEditor(cleo)).username).toBe('cleo')
  })

  it(`isn't needed for the users of other models`, async () => {
    const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
    await login(request)
    expect(
      await request('PATCH', `reviewers/${rita.id}`, { username: 'ria' })
    ).toMatchObject({ status: 200, data: { username: 'ria' } })
  })

  describe('the hashes of users', () => {
    it('are never taken from requests, hidden or not', async () => {
      const request = createClient()
      await login(request)
      const save = async (method: string, path: string, body: object) =>
        (await request(method, path, body)).status
      expect(await save('PATCH', `reviewers/${rita.id}`, { hash: 'x' })).toBe(
        200
      )
      expect(
        await save('POST', 'reviewers', { username: 'rob', hash: 'x' })
      ).toBe(201)
      expect(
        await save('POST', 'editors', { username: 'emi', hash: 'x' })
      ).toBe(
        201
      )
      expect(await getReviewers()).toMatchObject([
        { username: 'rita', hash },
        { username: 'rob', hash: null }
      ])
      const [emi] = await db
        .select()
        .from(editorsTable)
        .where(eq(editorsTable.username, 'emi'))
      expect(emi.hash).toBeNull()
    })

    it('are never taken from the graphs of requests', async () => {
      const request = createClient()
      await login(request)
      const { status } = await request('PATCH', `desks/${desk.id}`, {
        reviewers: [
          { id: rita.id, hash: 'x' },
          { username: 'rob', hash: 'x' }
        ]
      })
      expect(status).toBe(200)
      expect(await getReviewers()).toMatchObject([
        { username: 'rita', hash, deskId: desk.id },
        { username: 'rob', hash: null, deskId: desk.id }
      ])
    })

    it(`aren't needed for confirmed access without a login`, async () => {
      const request = createClient()
      const { status } = await request('PATCH', `reviewers/${rita.id}`, {
        hash: 'x'
      })
      expect(status).toBe(200)
      expect(await getReviewers()).toMatchObject([{ username: 'rita', hash }])
    })

    it('are taken from the saves of the server', async () => {
      await patchRecord(
        adapter,
        db,
        Reviewer,
        rita.id,
        { hash: 'y' },
        {
          fromClient: false
        }
      )
      expect(await getReviewers()).toMatchObject([
        { username: 'rita', hash: 'y' }
      ])
    })
  })

  describe('passwords in writes to users', () => {
    const isLoggedIn = async (request: Request) => (
      (await request('GET', 'account/self')).status === 200
    )

    it('hashes passwords on POST and PATCH without returning password or hash', async () => {
      const request = createClient()
      await login(request)
      const created = await request('POST', 'editors', {
        username: 'emi',
        password: 'emi secret pass'
      })
      expect(created.status).toBe(201)
      expect(created.data).not.toHaveProperty('password')
      expect(created.data).not.toHaveProperty('hash')
      const storedEmi = await getEditor(created.data)
      expect(await verifyPassword('emi secret pass', storedEmi.hash)).toBe(true)

      const other = createClient()
      expect(
        (
          await other('POST', 'account/login', {
            username: 'emi',
            password: 'emi secret pass'
          })
        ).status
      ).toBe(200)

      const patched = await request('PATCH', `editors/${created.data.id}`, {
        password: 'emi updated pass'
      })
      expect(patched.status).toBe(200)
      expect(patched.data).not.toHaveProperty('password')
      expect(patched.data).not.toHaveProperty('hash')
      expect(
        await verifyPassword(
          'emi updated pass',
          (await getEditor(created.data)).hash
        )
      ).toBe(true)
    })

    it('requires at least 8 characters in POST, PATCH, graphs, setPassword(), and record helpers', async () => {
      const request = createClient()
      await login(request)

      // `@ditojs/auth` POST /account/password:
      const authRes = await request('POST', 'account/password', {
        password: 'seven77'
      })
      expect(authRes.status).toBe(400)
      expect(Object.keys(authRes.data.errors)).toEqual(['password'])
      expect((await login(createClient())).status).toBe(200)

      // Model controller POST and PATCH:
      const postRes = await request('POST', 'editors', {
        username: 'short',
        password: 'seven77'
      })
      expect(postRes.status).toBe(400)
      expect(Object.keys(postRes.data.errors)).toEqual(['password'])

      const patchRes = await request('PATCH', `editors/${bob.id}`, {
        password: 'seven77'
      })
      expect(patchRes.status).toBe(400)
      expect(Object.keys(patchRes.data.errors)).toEqual(['password'])
      expect((await getEditor(bob)).hash).toBe(hash)

      // Graph PATCH:
      const graphRes = await request('PATCH', `desks/${desk.id}`, {
        editors: [{ id: cleo.id, password: 'seven77' }]
      })
      expect(graphRes.status).toBe(400)
      expect((await getEditor(cleo)).hash).toBe(hash)

      // Programmatic insertRecord / patchRecord:
      await expect(
        insertRecord(Editor, { username: 'short', password: '123' })
      ).rejects.toMatchObject({
        status: 400,
        errors: { password: expect.any(Array) }
      })
      await expect(
        patchUserRecord(Editor, ada.id, { password: '123' })
      ).rejects.toMatchObject({
        status: 400,
        errors: { password: expect.any(Array) }
      })

      const createdId = await insertRecord(Editor, {
        username: 'graphuser',
        password: 'valid password'
      })
      expect(
        await verifyPassword(
          'valid password',
          (await getEditor({ id: createdId })).hash
        )
      ).toBe(true)
      await patchUserRecord(Editor, createdId, {
        password: 'updated password'
      })
      expect(
        await verifyPassword(
          'updated password',
          (await getEditor({ id: createdId })).hash
        )
      ).toBe(true)
    })

    it('keeps the current session and ends others when patching own password', async () => {
      const request = createClient()
      const other = createClient()
      await login(request)
      await login(other)
      const { status, data } = await request('PATCH', `editors/${ada.id}`, {
        password: 'new sesame'
      })
      expect(status).toBe(200)
      expect(data).not.toHaveProperty('hash')
      expect(await isLoggedIn(request)).toBe(true)
      expect(await isLoggedIn(other)).toBe(false)
      expect(
        (
          await other('POST', 'account/login', {
            username: 'ada',
            password: 'new sesame'
          })
        ).status
      ).toBe(200)
    })

    it('keeps the session when users of another model change their password', async () => {
      const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
      // Unless it exists already, create a reviewer with the id of the editor:
      if (rita.id !== ada.id) {
        await db
          .insert(reviewersTable)
          .values({ id: ada.id, username: 'gil', hash })
      }
      const targetId = ada.id
      await login(request)
      expect(
        (
          await request('PATCH', `reviewers/${targetId}`, {
            password: 'new sesame'
          })
        ).status
      ).toBe(200)
      expect(await isLoggedIn(request)).toBe(true)
    })

    it('keeps the session when a password patch action fails after next()', async () => {
      const request = createClient({
        controllers: [
          defineModelController({
            path: 'failing',
            model: Editor,
            authorize: true,
            actions: {
              async 'patch :id'({ next }) {
                await next()
                throw new HttpError(409)
              }
            }
          })
        ]
      })
      await login(request)
      expect(
        await request('PATCH', `failing/${ada.id}`, {
          password: 'new sesame'
        })
      ).toMatchObject({ status: 409 })
      expect(await isLoggedIn(request)).toBe(true)
      expect((await getEditor(ada)).hash).toBe(hash)
    })

    it('requires confirmed access for password changes, also in graphs, and without a login', async () => {
      const request = createClient({ confirmedAccess: { expiresAfter: 0 } })
      await login(request)
      expect(
        await request('PATCH', `editors/${bob.id}`, {
          password: 'new sesame'
        })
      ).toMatchObject(confirmationRequired)
      expect(
        await request('PATCH', `editors/${ada.id}`, {
          password: 'new sesame'
        })
      ).toMatchObject(confirmationRequired)
      expect((await getEditor(bob)).hash).toBe(hash)

      // Existing user in graph needs confirmed access:
      expect(
        await request('PATCH', `desks/${desk.id}`, {
          editors: [{ id: cleo.id, password: 'new sesame' }]
        })
      ).toMatchObject(confirmationRequired)
      expect((await getEditor(cleo)).hash).toBe(hash)

      // New user in graph does not need confirmed access:
      expect(
        (
          await request('PATCH', `desks/${desk.id}`, {
            editors: [{ username: 'dora', password: 'open sesame' }]
          })
        ).status
      ).toBe(200)
      const [dora] = await db
        .select()
        .from(editorsTable)
        .where(eq(editorsTable.username, 'dora'))
      expect(await verifyPassword('open sesame', dora.hash)).toBe(true)

      // Without login -> 401:
      expect(
        (
          await createClient()('PATCH', `editors/${bob.id}`, {
            password: 'another one'
          })
        ).status
      ).toBe(401)

      // Without sessions -> 401:
      expect(
        (
          await createClient({ hasUsers: false })(
            'PATCH',
            `editors/${bob.id}`,
            {
              password: 'another one'
            }
          )
        ).status
      ).toBe(401)
    })

    it('rejects password on non-user models', async () => {
      const request = createClient()
      await login(request)
      const res = await request('POST', 'desks', {
        name: 'News',
        password: 'open sesame'
      })
      expect(res.status).toBe(400)
    })

    it('writes passwords into a custom hash property', async () => {
      const customUsersTable = pgTable('custom_users', {
        id: serial('id').primaryKey(),
        username: text('username').notNull().unique(),
        passwordHash: text('password_hash'),
        lastLogin: timestamp('last_login', { withTimezone: true })
      })
      const customClient = await createTestClient()
      await customClient.exec(`
        CREATE TABLE custom_users (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT,
          last_login TIMESTAMPTZ
        );
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          expires_at TIMESTAMPTZ
        );
      `)
      try {
        const customSchema = { customUsersTable, sessionsTable }
        const CustomUser = defineModel({
          schema: customSchema,
          table: 'customUsersTable',
          properties: { passwordHash: { hidden: true } }
        })
        const CustomSession = defineModel({
          schema: customSchema,
          table: 'sessionsTable'
        })
        const customAdapter = createDrizzleAdapter({
          models: { CustomUser, CustomSession },
          database: relations => drizzle({ client: customClient, relations })
        })
        const customApp = new Application({
          config: { log: false },
          adapters: { main: customAdapter }
        })
        await customApp.setup()
        const customUsers = createUsers(CustomUser, {
          secrets: ['custom-secret-0123456789abcdef'],
          session: { model: CustomSession, expiresAfter: '1h', secure: false },
          properties: { hash: 'passwordHash' }
        })
        const customHono = createHono({ csrf: false })
        customHono.route(
          '/api',
          createApi({
            users: customUsers,
            controllers: [
              defineModelController({
                path: 'custom-users',
                model: CustomUser,
                authorize: true,
                actions: { 'post': true, 'patch :id': true }
              })
            ]
          })
        )
        const postRes = await customHono.request('/api/custom-users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'zoe',
            password: 'custom-hash-pass'
          })
        })
        expect(postRes.status).toBe(201)
        const created = await postRes.json()
        expect(created).not.toHaveProperty('password')
        expect(created).not.toHaveProperty('passwordHash')
        const verified = await customUsers.verifyLogin(
          'zoe',
          'custom-hash-pass'
        )
        expect(verified?.username).toBe('zoe')
        // Logins replace bcrypt hashes there, also of short passwords:
        await insertRows(customAdapter.db, customUsersTable, {
          username: 'fred',
          passwordHash: bcryptHash
        })
        const getHash = async () =>
          (await customUsers.findByUsername('fred'))!.passwordHash
        expect(await customUsers.verifyLogin('fred', 'wrong')).toBe(null)
        expect(await getHash()).toBe(bcryptHash)
        const fred = await customUsers.verifyLogin('fred', 'secret')
        expect(fred!.passwordHash).toMatch(/^\$argon2id\$/)
        expect(await getHash()).toBe(fred!.passwordHash)
        expect(await customUsers.verifyLogin('fred', 'secret')).toEqual(fred)
        // Logins at the same time all get the stored hash, for their sessions:
        await insertRows(customAdapter.db, customUsersTable, {
          username: 'gus',
          passwordHash: bcryptHash
        })
        const logins = await Promise.all([
          customUsers.verifyLogin('gus', 'secret'),
          customUsers.verifyLogin('gus', 'secret')
        ])
        const gus = await customUsers.findByUsername('gus')
        expect(gus!.passwordHash).toMatch(/^\$argon2id\$/)
        expect(logins).toEqual([gus, gus])
      } finally {
        await customClient.close()
      }
    })

    it('validates user columns and hidden hash, guards findByUsername(), and clones wrapped user toJSON()', async () => {
      const dupUsersTable = pgTable('dup_users', {
        id: serial('id').primaryKey(),
        email: text('email').notNull(),
        passwordHash: text('password_hash'),
        signedInAt: timestamp('signed_in_at', { withTimezone: true }),
        meta: text('meta')
      })
      const dupClient = await createTestClient()
      await dupClient.exec(`
        CREATE TABLE dup_users (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          password_hash TEXT,
          signed_in_at TIMESTAMPTZ,
          meta TEXT
        );
      `)
      try {
        const dupSchema = { dupUsersTable }
        const UnhiddenUser = defineModel({
          schema: dupSchema,
          table: 'dupUsersTable'
        })
        const ValidUser = defineModel({
          schema: dupSchema,
          table: 'dupUsersTable',
          properties: { passwordHash: { hidden: true } }
        })
        const dupAdapter = createDrizzleAdapter({
          models: { UnhiddenUser, ValidUser },
          database: relations => drizzle({ client: dupClient, relations })
        })
        const dupApp = new Application({
          config: { log: false },
          adapters: { main: dupAdapter }
        })
        await dupApp.setup()
        // Missing properties throw:
        expect(() =>
          dupAdapter.createUserSource(ValidUser, undefined, {
            properties: {
              username: 'missing',
              hash: 'passwordHash',
              lastLogin: 'signedInAt'
            }
          })
        ).toThrow(`Unknown property 'missing' on user model 'ValidUser'.`)
        expect(() =>
          dupAdapter.createUserSource(ValidUser, undefined, {
            properties: {
              username: 'email',
              hash: 'missingHash',
              lastLogin: 'signedInAt'
            }
          })
        ).toThrow(`Unknown property 'missingHash' on user model 'ValidUser'.`)
        expect(() =>
          dupAdapter.createUserSource(ValidUser, undefined, {
            properties: {
              username: 'email',
              hash: 'passwordHash',
              lastLogin: 'missingLogin'
            }
          })
        ).toThrow(`Unknown property 'missingLogin' on user model 'ValidUser'.`)
        // Unhidden hash property throws:
        expect(() =>
          dupAdapter.createUserSource(UnhiddenUser, undefined, {
            properties: {
              username: 'email',
              hash: 'passwordHash',
              lastLogin: 'signedInAt'
            }
          })
        ).toThrow(
          "Unable to use 'passwordHash' of 'UnhiddenUser' without `hidden`."
        )

        const source = dupAdapter.createUserSource(ValidUser, undefined, {
          properties: {
            username: 'email',
            hash: 'passwordHash',
            lastLogin: 'signedInAt'
          }
        })
        await dupAdapter.db.insert(dupUsersTable).values([
          { email: 'dup@example.com', passwordHash: 'h1', meta: 'first' },
          { email: 'dup@example.com', passwordHash: 'h2', meta: 'second' }
        ])
        // Non-string username returns null without querying:
        expect(await source.findByUsername({ eq: 'dup@example.com' } as any))
          .toBeNull()
        // Duplicate usernames resolve cleanly to the first row:
        const found = await source.findByUsername('dup@example.com')
        expect(found).toMatchObject({ email: 'dup@example.com', meta: 'first' })
        expect(source.getHash?.(found!)).toBe('h1')
        expect(source.getLastLogin?.(found!)).toBeNull()
        // toJSON() strips hidden hash without mutating the live wrapped row:
        const json = (found as any).toJSON()
        expect(json).not.toHaveProperty('passwordHash')
        expect(source.getHash?.(found!)).toBe('h1')
      } finally {
        await dupClient.close()
      }
    })

    it('enforces createUsers() minPasswordLength on writes, setPassword(), and password action, never at login', async () => {
      const lenClient = await createTestClient()
      await lenClient.exec(`
        CREATE TABLE desks (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE editors (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          name TEXT,
          roles JSONB,
          active_until TIMESTAMPTZ,
          hash TEXT,
          last_login TIMESTAMPTZ,
          desk_id INTEGER REFERENCES desks(id)
        );
        CREATE TABLE reviewers (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          hash TEXT,
          last_login TIMESTAMPTZ,
          desk_id INTEGER REFERENCES desks(id)
        );
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          expires_at TIMESTAMPTZ
        );
      `)
      const LenEditor = defineModel({
        schema,
        table: 'editorsTable',
        properties: { hash: { hidden: true } }
      })
      const LenReviewer = defineModel({
        schema,
        table: 'reviewersTable',
        properties: { hash: { hidden: true } }
      })
      const LenDesk = defineModel({
        schema,
        table: 'desksTable',
        relations: r => ({
          editors: r.many.editorsTable({
            from: r.desksTable.id,
            to: r.editorsTable.deskId
          })
        }),
        ownedRelations: ['editors']
      })
      const LenSession = defineModel({ schema, table: 'sessionsTable' })
      const lenAdapter = createDrizzleAdapter({
        models: {
          Editor: LenEditor,
          Reviewer: LenReviewer,
          Desk: LenDesk,
          Session: LenSession
        },
        deleteExpiredRecordsEvery: false,
        database: relations => drizzle({ client: lenClient, relations })
      })
      const lenApp = new Application({
        config: { log: false },
        adapters: { main: lenAdapter }
      })
      await lenApp.setup()
      try {
        // Seed a legacy user with a 6-character password hash:
        const legacyHash = await hashPassword('secret')
        const [legacy] = await insertRows(lenAdapter.db, editorsTable, {
          username: 'legacy',
          hash: legacyHash
        })

        // 1. Stricter minPasswordLength (12):
        const strictUsers = createUsers(LenEditor, {
          secrets: ['len-secret'],
          session: { expiresAfter: '1h' },
          minPasswordLength: 12
        })
        const strictApi = createHono({ csrf: false })
        strictApi.route(
          '/api',
          createApi({
            users: strictUsers,
            controllers: [
              defineController({
                path: 'account',
                mixins: [strictUsers.defineActions()]
              }),
              defineModelController({
                model: LenEditor,
                path: 'editors',
                authorize: true,
                actions: { 'post': true, 'patch :id': true }
              })
            ]
          })
        )
        let cookie = ''
        const send = async (method: string, url: string, body?: unknown) => {
          const headers: Record<string, string> = {}
          if (cookie) headers.cookie = cookie
          if (body !== undefined) headers['content-type'] = 'application/json'
          const res = await strictApi.request(url, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body)
          })
          const setCookie = res.headers.get('set-cookie')
          if (setCookie) cookie = setCookie.split(';')[0]
          return {
            status: res.status,
            data: res.status === 204 ? undefined : await res.json()
          }
        }
        // Login never checks minPasswordLength:
        expect(
          (
            await send('POST', '/api/account/login', {
              username: 'legacy',
              password: 'secret'
            })
          ).status
        ).toBe(200)
        // Auth password action rejects < 12 chars:
        expect(
          (
            await send('POST', '/api/account/password', {
              password: 'eleven11111'
            })
          ).status
        ).toBe(400)
        // Model POST / PATCH / insertRecord / setPassword reject < 12 chars:
        expect(
          (
            await send('POST', '/api/editors', {
              username: 'short',
              password: 'eleven11111'
            })
          ).status
        ).toBe(400)
        expect(
          (
            await send('PATCH', `/api/editors/${legacy.id}`, {
              password: 'eleven11111'
            })
          ).status
        ).toBe(400)
        await expect(
          insertRecord(LenEditor, {
            username: 'short',
            password: 'eleven11111'
          })
        ).rejects.toMatchObject({ status: 400 })
        const loadedLegacy = await strictUsers.findById(`${legacy.id}`)
        await expect(
          strictUsers.setPassword(loadedLegacy!, 'eleven11111')
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          strictUsers.setPassword(loadedLegacy!, 'twelve123456')
        ).resolves.toBeUndefined()

        // Graph write through another model (`Desk.editors`) enforces length:
        await expect(
          insertRecord(LenDesk, {
            name: 'Editorial',
            editors: [{ username: 'nested-short', password: 'eleven11111' }]
          })
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          insertRecord(LenDesk, {
            name: 'Editorial',
            editors: [{ username: 'nested-ok', password: 'twelve123456' }]
          })
        ).resolves.toEqual(expect.any(Number))

        // 2. Two createUsers() on two user models (8 and 6), each per model:
        createUsers(LenEditor, {
          secrets: ['len-secret'],
          session: { expiresAfter: '1h' },
          minPasswordLength: 8
        })
        const reviewerUsers = createUsers(LenReviewer, {
          secrets: ['len-secret'],
          session: { expiresAfter: '1h' },
          minPasswordLength: 6
        })
        await expect(
          insertRecord(LenEditor, { username: 'e-short', password: 'six666' })
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          insertRecord(LenEditor, { username: 'e-ok', password: 'eight888' })
        ).resolves.toEqual(expect.any(Number))
        await expect(
          insertRecord(LenReviewer, { username: 'r-short', password: 'five5' })
        ).rejects.toMatchObject({ status: 400 })
        const reviewerId = await insertRecord(LenReviewer, {
          username: 'r-ok',
          password: 'six666'
        })
        const reviewerUser = await reviewerUsers.findById(`${reviewerId}`)
        await expect(
          reviewerUsers.setPassword(reviewerUser!, 'five5')
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          reviewerUsers.setPassword(reviewerUser!, 'six666')
        ).resolves.toBeUndefined()
      } finally {
        await lenClient.close()
      }
    })
  })
})
