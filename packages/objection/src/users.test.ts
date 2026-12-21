import bcrypt from 'bcryptjs'
import { Application } from '@ditojs/app'
import { createUsers, type CreateUsersOptions } from '@ditojs/auth'
import {
  createApi,
  createHono,
  defineController,
  HttpError,
  type ControllerDefinition
} from '@ditojs/server'
import {
  createObjectionAdapter,
  CredentialModel,
  Model,
  SessionModel,
  UserModel,
  type ModelProperties,
  type ModelShapes,
  type ModelRelations
} from './index.ts'
import { TOTP } from 'otpauth'
import { createClient } from '../../server/src/test/client.ts'
import { createTestKnex } from '../../../tests/utils/test-knex.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'
import { defineModelController, type Shape } from './index.ts'
import { createRequest } from './test/createRequest.ts'

class Session extends SessionModel {}

class Credential extends CredentialModel {
  declare id: number
}

class Member extends UserModel {
  declare id: number
  declare username: string
  declare nickname: string | null
  declare roles: string[]

  static override properties: ModelProperties = {
    username: { type: 'string', required: true },
    teamId: { type: 'integer', nullable: true },
    nickname: { type: 'string', nullable: true },
    roles: { type: 'array', items: { type: 'string' }, nullable: true }
  }

  static override shapes: ModelShapes = {
    withRoles: { properties: { roles: true } }
  }
}

class Guest extends UserModel {
  declare id: number
  declare username: string

  static override properties: ModelProperties = {
    username: { type: 'string', required: true }
  }
}

class Team extends Model {
  declare id: number

  static override properties: ModelProperties = {
    name: { type: 'string' }
  }

  static override relations: ModelRelations = {
    members: {
      relation: 'hasMany',
      from: 'Team.id',
      to: 'Member.teamId',
      owner: true
    }
  }
}

describe('users of Objection models', () => {
  const models = { Session, Credential, Member, Guest, Team }
  const app = createTestApp({ models })
  const members = createUsers(Member, {
    secrets: ['cookie secret'],
    session: { model: Session, expiresAfter: '1h' },
    credentials: { model: Credential },
    name: 'Dito',
    totp: { secret: 'totp secret' }
  })
  const credentials = app.adapter.createCredentials(Member, Credential)
  let ada: Member
  let bob: Member
  let memberCount = 0

  function createMemberModel() {
    const name = `Member${++memberCount}`
    const model = {
      [name]: class extends Member {
        static override tableName = 'Member'
        static override isInitialized = false
      }
    }[name]
    app.adapter.addModel(model)
    return model
  }

  beforeAll(async () => {
    await createTestDatabase(app)
    // The test database has columns also for computed properties:
    for (const { tableName } of [Member, Guest]) {
      await app.adapter.knex.schema.alterTable(tableName, table => {
        table.dropColumn('password')
      })
    }
    await app.setup()
  })

  beforeEach(async () => {
    for (const name of Object.keys(models))
      await app.adapter.knex(name).delete()
    ada = await insertMember('ada')
    bob = await insertMember('bob')
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  const insertMember = (username: string) =>
    Member.query().insertAndFetch({
      username,
      password: 'open sesame',
      roles: ['editor']
    })

  function createTestClient({
    reconfirmAfter,
    controllers = [],
    find,
    sendResetLink,
    properties
  }: {
    reconfirmAfter?: number
    controllers?: ControllerDefinition[]
    find?: Shape
    sendResetLink?: (context: { url: string }) => void
    properties?: CreateUsersOptions<Member>['properties']
  } = {}) {
    let clientUsers = members
    let memberModel: typeof Member = Member
    let teamModel: typeof Team = Team
    if (
      reconfirmAfter !== undefined ||
      find !== undefined ||
      sendResetLink !== undefined ||
      properties !== undefined
    ) {
      memberModel = createMemberModel()
      const teamName = `Team${memberCount}`
      teamModel = {
        [teamName]: class extends Model {
          declare id: number
          static override tableName = 'Team'
          static override properties = Team.properties
          static override relations: ModelRelations = {
            members: {
              relation: 'hasMany',
              from: `${teamName}.id`,
              to: `${memberModel.name}.teamId`,
              owner: true
            }
          }
        }
      }[teamName]
      app.adapter.addModel(teamModel)
      clientUsers = createUsers(memberModel, {
        secrets: ['cookie secret'],
        session: { model: Session, expiresAfter: '1h' },
        credentials: { model: Credential },
        find,
        name: 'Dito',
        reconfirmAfter,
        properties,
        totp: { secret: 'totp secret' },
        passwordReset: sendResetLink && {
          confirmUrl: 'https://example.com/#{token}',
          send: sendResetLink
        }
      })
      memberModel.setup()
      memberModel.isInitialized = true
      teamModel.setup()
      teamModel.isInitialized = true
    }
    const actions = {
      'get :id': true,
      'post': true,
      'patch :id': true
    } as const
    const hono = createHono()
    hono.route(
      '/',
      createApi({
        users: clientUsers,
        onError: ({ error }) => {
          throw error
        },
        controllers: [
          defineController({
            path: 'account',
            mixins: [clientUsers.defineActions()]
          }),
          defineModelController({
            path: 'members',
            model: memberModel,
            authorize: true,
            actions: { ...actions, 'delete :id': true }
          }),
          defineModelController({
            path: 'guests',
            model: Guest,
            authorize: true,
            actions
          }),
          defineModelController({
            path: 'teams',
            model: teamModel,
            authorize: true,
            graph: true,
            actions
          }),
          ...controllers
        ]
      })
    )
    return createClient(hono.fetch)
  }

  type Client = ReturnType<typeof createTestClient>

  const login = (client: Client, username = 'ada', password = 'open sesame') =>
    client.post('/account/login', { username, password })

  const isLoggedIn = async (client: Client) => (
    (await client.get('/account/self')).status === 200
  )

  const confirmationRequired = {
    status: 403,
    data: { confirmationRequired: true }
  }

  describe('sessions', () => {
    it('logs in with a password and out again', async () => {
      const client = createTestClient()
      expect((await login(client, 'ada', 'wrong')).status).toBe(401)
      expect((await login(client, 'nobody')).status).toBe(401)
      const { status, data } = await login(client)
      expect(status).toBe(200)
      expect(data.user).toMatchObject({ id: ada.id, username: 'ada' })
      expect(data.user).not.toHaveProperty('hash')
      expect((await ada.$query()).lastLogin).toBeInstanceOf(Date)
      expect((await client.get('/account/self')).data.id).toBe(ada.id)
      expect(await Session.query().resultSize()).toBe(1)
      await client.post('/account/logout')
      expect(await isLoggedIn(client)).toBe(false)
      expect(await Session.query().resultSize()).toBe(0)
    })

    it('ignores expired sessions', async () => {
      const client = createTestClient()
      await login(client)
      await Session.query().patch({ expiresAt: new Date(Date.now() - 1) })
      expect(await isLoggedIn(client)).toBe(false)
    })

    it('reads the roles of the users', async () => {
      const client = createTestClient({
        controllers: [
          defineController({
            path: 'texts',
            actions: {
              'get': { authorize: 'editor', handler: ({ user }) => user },
              'get admin': { authorize: 'admin', handler: () => 'ok' }
            }
          })
        ]
      })
      expect((await client.get('/texts')).status).toBe(401)
      await login(client)
      expect((await client.get('/texts')).data.id).toBe(ada.id)
      expect((await client.get('/texts/admin')).status).toBe(403)
    })
  })

  describe('passwords', () => {
    it('keeps the session, and ends the other ones', async () => {
      const client = createTestClient()
      const other = createTestClient()
      await login(client)
      await login(other)
      expect(
        (await client.post('/account/password', { password: 'new sesame' }))
          .status
      ).toBe(204)
      expect(await isLoggedIn(client)).toBe(true)
      expect(await isLoggedIn(other)).toBe(false)
      expect((await login(other, 'ada', 'new sesame')).status).toBe(200)
    })

    it('need 8 characters by default', async () => {
      const client = createTestClient()
      await login(client)
      const { status, data } = await client.post('/account/password', {
        password: 'seven77'
      })
      expect(status).toBe(400)
      expect(Object.keys(data.errors)).toEqual(['password'])
      expect((await login(createTestClient())).status).toBe(200)
    })

    it('keeps the session also in model controllers', async () => {
      const client = createTestClient()
      const other = createTestClient()
      await login(client)
      await login(other)
      const { status, data } = await client.request(
        'PATCH',
        `/members/${ada.id}`,
        { password: 'new sesame' }
      )
      expect(status).toBe(200)
      expect(data).not.toHaveProperty('hash')
      expect(await isLoggedIn(client)).toBe(true)
      expect(await isLoggedIn(other)).toBe(false)
    })

    it('keeps the session when users of another model change it', async () => {
      const client = createTestClient({ reconfirmAfter: 0 })
      // A guest with the id of the logged-in member:
      await Guest.query().insert({
        id: ada.id,
        username: 'gil',
        password: 'open sesame'
      })
      await login(client)
      expect(
        (
          await client.request('PATCH', `/guests/${ada.id}`, {
            password: 'new sesame'
          })
        ).status
      ).toBe(200)
      expect(await isLoggedIn(client)).toBe(true)
    })

    it('keeps the session when the change fails', async () => {
      const client = createTestClient({
        controllers: [
          defineModelController({
            path: 'failing',
            model: Member,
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
      await login(client)
      expect(
        await client.request('PATCH', `/failing/${ada.id}`, {
          password: 'new sesame'
        })
      ).toMatchObject({ status: 409 })
      expect(await isLoggedIn(client)).toBe(true)
    })

    it('leaves out hashes in the body, as all hidden properties', async () => {
      const client = createTestClient()
      await login(client)
      expect(
        (await client.request('PATCH', `/members/${bob.id}`, { hash: 'x' }))
          .status
      ).toBe(200)
      expect((await bob.$query()).hash).toBe(bob.hash)
    })
  })

  describe('confirmed access', () => {
    it('is needed for passwords and changed usernames', async () => {
      const client = createTestClient({ reconfirmAfter: 0 })
      await login(client)
      const patch = (body: object, { id } = bob) =>
        client.request('PATCH', `/members/${id}`, body)
      expect(await patch({ password: 'new sesame' })).toMatchObject(
        confirmationRequired
      )
      expect(await patch({ username: 'bo' })).toMatchObject(
        confirmationRequired
      )
      expect(await patch({ password: 'new sesame' }, ada)).toMatchObject(
        confirmationRequired
      )
      expect((await patch({ username: 'bob', roles: [] })).status).toBe(200)
      expect(await bob.$query()).toMatchObject({
        username: 'bob',
        hash: bob.hash
      })
    })

    it('is needed for the username that createUsers() names', async () => {
      await Member.query().patch({ nickname: 'Lovelace' }).findById(ada.id)
      const client = createTestClient({
        reconfirmAfter: 0,
        properties: { username: 'nickname' }
      })
      await login(client, 'Lovelace')
      const patch = (body: object) =>
        client.request('PATCH', `/members/${bob.id}`, body)
      expect(await patch({ nickname: 'Bo' })).toMatchObject(
        confirmationRequired
      )
      expect((await patch({ username: 'bo' })).status).toBe(200)
    })

    it('lasts after a login', async () => {
      const client = createTestClient()
      await login(client)
      expect(
        (
          await client.request('PATCH', `/members/${bob.id}`, {
            username: 'bo'
          })
        ).status
      ).toBe(200)
    })

    it('is needed without a login too', async () => {
      const client = createTestClient()
      expect(
        (
          await client.request('PATCH', `/members/${bob.id}`, {
            password: 'another one'
          })
        ).status
      ).toBe(401)
    })

    it('is refused in APIs without sessions', async () => {
      const request = createRequest([
        defineModelController({
          path: 'members',
          model: Member,
          authorize: true,
          actions: { 'patch :id': true }
        })
      ])
      const patch = async (body: object) =>
        (await request('PATCH', `members/${bob.id}`, body)).status
      expect(await patch({ password: 'another one' })).toBe(401)
      expect(await patch({ username: 'bo' })).toBe(401)
      expect(await patch({ roles: [] })).toBe(200)
      expect(await bob.$query()).toMatchObject({
        username: 'bob',
        hash: bob.hash
      })
    })

    it('is needed for existing users in graphs', async () => {
      const client = createTestClient({ reconfirmAfter: 0 })
      const team = await Team.query().insertGraph({
        name: 'One',
        members: [{ username: 'cleo', password: 'open sesame' }]
      } as object)
      const [cleo] = await Member.query().where('username', 'cleo')
      await login(client)
      const patch = (member: object) =>
        client.request('PATCH', `/teams/${team.id}`, { members: [member] })
      expect(
        await patch({ id: cleo.id, password: 'new sesame' })
      ).toMatchObject(
        confirmationRequired
      )
      expect((await cleo.$query()).hash).toBe(cleo.hash)
      expect((await patch({ id: cleo.id, username: 'cleo' })).status).toBe(200)
      // New users don't need it:
      expect(
        (await patch({ username: 'dora', password: 'open sesame' })).status
      ).toBe(200)
      expect(
        (
          await client.post('/members', {
            username: 'emi',
            password: 'open sesame'
          })
        ).status
      ).toBe(201)
    })

    it(`isn't needed for the users of other models`, async () => {
      const client = createTestClient({ reconfirmAfter: 0 })
      const guest = await Guest.query().insertAndFetch({
        username: 'gil',
        password: 'open sesame'
      })
      await login(client)
      expect(
        (
          await client.request('PATCH', `/guests/${guest.id}`, {
            password: 'new sesame'
          })
        ).status
      ).toBe(200)
    })
  })

  describe('credentials', () => {
    const generate = (secret: string) => new TOTP({ secret }).generate()

    async function setUpTotp(client: Client) {
      await login(client)
      const { secret } = (await client.post('/account/totp')).data
      const { data } = await client.post('/account/totp-confirm', {
        code: generate(secret)
      })
      return data.backupCodes as string[]
    }

    const loginWithCode = async (code: string) => {
      const client = createTestClient()
      await login(client)
      return (await client.post('/account/login-code', { code })).status
    }

    it('logs in with codes, each accepted once', async () => {
      const client = createTestClient()
      const [code, ...codes] = await setUpTotp(client)
      const other = createTestClient()
      expect((await login(other)).data).toEqual({ codeRequired: true })
      expect(await isLoggedIn(other)).toBe(false)
      expect(await loginWithCode(code)).toBe(200)
      expect(await loginWithCode(code)).toBe(401)
      expect((await client.get('/account/totp')).data).toEqual({
        enabled: true,
        backupCodes: codes.length
      })
      expect(await Credential.query().first()).toMatchObject({
        userModel: 'Member',
        userId: `${ada.id}`,
        data: { failures: 1 }
      })
    })

    it('accepts a code once, also in parallel requests', async () => {
      const [code] = await setUpTotp(createTestClient())
      const statuses = await Promise.all([
        loginWithCode(code),
        loginWithCode(code),
        loginWithCode(code)
      ])
      expect(statuses.sort()).toEqual([200, 401, 401])
    })

    it('deletes them along with their users', async () => {
      const client = createTestClient()
      await setUpTotp(client)
      await client.delete(`/members/${bob.id}`)
      expect(await Credential.query().resultSize()).toBe(1)
      await client.delete(`/members/${ada.id}`)
      expect(await Credential.query().resultSize()).toBe(0)
      expect(await isLoggedIn(client)).toBe(false)
    })

    it('deletes them along with users deleted outside of the API', async () => {
      await credentials.insert(ada, 'passkey', { key: 'key', data: {} })
      await Member.query().deleteById(ada.id)
      expect(await Credential.query().resultSize()).toBe(0)
    })

    it('stores them by user, type and key', async () => {
      const data = { counter: 0 }
      const { id } = await credentials.insert(ada, 'passkey', {
        key: 'key-1',
        name: 'Laptop',
        data
      })
      await credentials.insert(ada, 'passkey', { key: 'key-2', data })
      expect(await credentials.findByKey('passkey', 'key-1')).toMatchObject({
        id,
        userId: `${ada.id}`,
        name: 'Laptop'
      })
      expect(await credentials.findByKey('passkey', 'key-3')).toBe(null)
      expect(await credentials.findByKey('totp', 'key-1')).toBe(null)
      await credentials.update(id, {
        data: { counter: 1 },
        lastUsedAt: new Date()
      })
      expect(await credentials.list(ada, 'passkey')).toMatchObject([
        { key: 'key-1', data: { counter: 1 }, lastUsedAt: expect.any(Date) },
        { key: 'key-2', data, lastUsedAt: null }
      ])
      expect(await credentials.list(bob, 'passkey')).toEqual([])
      // The id of a path fits the type of the model's id, or deletes nothing:
      expect(await credentials.delete(ada, 'passkey', 'abc')).toBe(0)
      expect(await credentials.delete(ada, 'passkey', '1.5')).toBe(0)
      expect(await credentials.delete(ada, 'passkey', `${id}`)).toBe(1)
      expect(await credentials.list(ada, 'passkey')).toMatchObject([
        { key: 'key-2' }
      ])
    })

    it('locks no credential of users without one', async () => {
      expect(
        await credentials.lockFirst(bob, 'totp', async credential => credential)
      ).toBe(null)
    })

    it('turns TOTP off', async () => {
      const client = createTestClient()
      await setUpTotp(client)
      expect((await client.delete('/account/totp')).status).toBe(204)
      expect(await Credential.query().resultSize()).toBe(0)
    })
  })

  describe('without credentials', () => {
    const createMembers = (
      options: Pick<
        CreateUsersOptions<Member>,
        'passkeys' | 'totp' | 'properties'
      >
    ) => {
      const model = createMemberModel()
      const users = createUsers(model, {
        secrets: ['cookie secret'],
        session: { model: Session, expiresAfter: '1h' },
        name: 'Dito',
        ...options
      })
      model.setup()
      model.isInitialized = true
      return users
    }

    it('logs in with passwords', async () => {
      const members = createMembers({})
      const hono = createHono()
      hono.route(
        '/',
        createApi({
          adapter: app.adapter,
          users: members,
          controllers: [
            defineController({
              path: 'account',
              mixins: [members.defineActions()]
            })
          ]
        })
      )
      const client = createClient(hono.fetch)
      expect((await login(client)).status).toBe(200)
      expect(await isLoggedIn(client)).toBe(true)
    })

    it('logs in with the username that createUsers() names', async () => {
      await Member.query().patch({ nickname: 'Lovelace' }).findById(ada.id)
      const members = createMembers({ properties: { username: 'nickname' } })
      const hono = createHono()
      hono.route(
        '/',
        createApi({
          adapter: app.adapter,
          users: members,
          controllers: [
            defineController({
              path: 'account',
              mixins: [members.defineActions()]
            })
          ]
        })
      )
      const client = createClient(hono.fetch)
      expect((await login(client)).status).toBe(401)
      expect((await login(client, 'Lovelace')).status).toBe(200)
      expect(await isLoggedIn(client)).toBe(true)
    })

    it('throws with passkeys or TOTP', () => {
      expect(() => createMembers({ passkeys: true }).defineActions()).toThrow(
        'Unable to use passkeys without `credentials`.'
      )
      expect(() =>
        createMembers({ totp: { secret: 'totp secret' } }).defineActions()
      ).toThrow('Unable to use TOTP without `credentials`.')
    })
  })

  describe('`self` and `isSelf`', () => {
    function createSelfClient() {
      const actions = {
        'get :id': { authorize: members.isSelf },
        'patch :id': { authorize: members.isSelf }
      }
      const hono = createHono()
      hono.route(
        '/',
        createApi({
          users: members,
          controllers: [
            defineController({
              path: 'account',
              mixins: [members.defineActions()]
            }),
            defineModelController({
              path: 'members',
              model: Member,
              mixins: [members.defineActions()],
              actions: {
                ...actions,
                'get :id/roles': {
                  authorize: members.isSelf,
                  handler: async ({ id, fetchRecord }) => ({
                    id,
                    roles: (await fetchRecord()).roles
                  })
                }
              }
            }),
            defineModelController({
              path: 'guests',
              model: Guest,
              mixins: [members.defineActions()],
              actions
            })
          ]
        })
      )
      return createClient(hono.fetch)
    }

    it('resolves `self` to the logged-in user in their model controller', async () => {
      const client = createSelfClient()
      await login(client)
      expect(await client.get('/members/self/roles')).toMatchObject({
        status: 200,
        data: { id: ada.id, roles: ['editor'] }
      })
      expect(
        await client.request('PATCH', '/members/self', { teamId: null })
      ).toMatchObject({ status: 200, data: { id: ada.id } })
    })

    it('responds with 401 for `self` without a login', async () => {
      const client = createSelfClient()
      expect(
        (await client.request('PATCH', '/members/self', { teamId: null }))
          .status
      ).toBe(401)
      expect((await client.get('/members/self/roles')).status).toBe(401)
    })

    it('authorizes only the own record', async () => {
      const client = createSelfClient()
      await login(client)
      expect((await client.get(`/members/${ada.id}`)).status).toBe(200)
      expect((await client.get(`/members/${bob.id}`)).status).toBe(403)
      expect(
        (
          await client.request('PATCH', `/members/${bob.id}`, {
            teamId: null
          })
        ).status
      ).toBe(403)
    })

    it('leaves `self` and records of other models alone', async () => {
      const client = createSelfClient()
      await Guest.query().insert({ id: ada.id, username: 'ada' })
      await login(client)
      expect((await client.get(`/guests/${ada.id}`)).status).toBe(403)
      expect(
        (await client.request('PATCH', '/guests/self', { username: 'eve' }))
          .status
      ).toBe(400)
    })

    it('keeps `get self` in plain controllers', async () => {
      const client = createSelfClient()
      expect((await client.get('/account/self')).status).toBe(204)
      await login(client)
      expect(await client.get('/account/self')).toMatchObject({
        status: 200,
        data: { id: ada.id }
      })
    })
  })

  describe('with `find`', () => {
    const createMembers = (find: Shape | string) => {
      const model = createMemberModel()
      const users = createUsers(model, {
        secrets: ['cookie secret'],
        session: { model: Session, expiresAfter: '1h' },
        find
      })
      model.setup()
      model.isInitialized = true
      return users
    }

    it('only finds the users of its conditions', async () => {
      const members = createMembers({ where: { teamId: { isNotNull: true } } })
      expect(await members.findById(`${ada.id}`)).toBe(null)
      expect(await members.verifyLogin('ada', 'open sesame')).toBe(null)
      const team = await Team.query().insert({ name: 'Engines' })
      await ada.$query().patch({ teamId: team.id })
      expect(await members.findByUsername('ada')).toMatchObject({ id: ada.id })
      const user = await members.verifyLogin('ada', 'open sesame')
      expect(user).toMatchObject({ id: ada.id })
    })

    it.each([[{ properties: { roles: true as const } }], ['withRoles']])(
      'loads the properties of %j, and those that logins need',
      async find => {
        const members = createMembers(find)
        const user = await members.verifyLogin('ada', 'open sesame')
        expect(user!.toJSON()).toEqual({
          id: ada.id,
          username: 'ada',
          lastLogin: null,
          roles: ['editor']
        })
      }
    )
  })

  it('ends reset links with a login, also with `find` properties', async () => {
    let url = ''
    const client = createTestClient({
      find: { properties: { roles: true } },
      sendResetLink: context => {
        url = context.url
      }
    })
    await client.post('/account/password-reset', { username: 'ada' })
    const token = url.slice('https://example.com/#'.length)
    await login(createTestClient({ find: { properties: { roles: true } } }))
    expect(
      await client.post('/account/password-reset-confirm', {
        token,
        password: 'new secret'
      })
    ).toMatchObject({ status: 400 })
  })

  it('finds users by id, also for ids of no user', async () => {
    expect(await members.findById(`${ada.id}`)).toMatchObject({ id: ada.id })
    expect(await members.findById('0')).toBe(null)
    expect(await members.findById('none')).toBe(null)
  })

  it('validates passwords on graph writes', async () => {
    await expect(
      Member.query().insertGraph({ username: 'short', password: '123' })
    ).rejects.toMatchObject({
      status: 400,
      errors: { password: expect.any(Array) }
    })
    await expect(
      Member.query().patchGraph({ id: ada.id, password: '123' })
    ).rejects.toMatchObject({
      status: 400,
      errors: { password: expect.any(Array) }
    })
    const created = await Member.query().insertGraphAndFetch({
      username: 'graphuser',
      password: 'valid password'
    })
    expect(await created.$verifyPassword('valid password')).toBe(true)
    await Member.query().patchGraph({
      id: created.id,
      password: 'updated password'
    })
    const updated = await Member.query().findById(created.id)
    expect(await updated!.$verifyPassword('updated password')).toBe(true)
  })
})

describe('createUsers() with a credential model without its mixin', () => {
  it('throws', async () => {
    class Visitor extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { Visitor } })
    expect(() =>
      createUsers(Visitor, {
        secrets: ['cookie secret'],
        session: { model: Session, expiresAfter: '1h' },
        credentials: { model: Session }
      })
    ).toThrow(
      `Unable to store the credentials of 'Visitor' without a model with \`CredentialMixin\`.`
    )
    await destroyTestApp(app)
  })
})

describe('createUsers() default and explicit session and credential models', () => {
  const createAccountModel = () =>
    class Account extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
  class CustomSession extends SessionModel {}
  class CustomCredential extends CredentialModel {
    declare id: number
  }

  it('defaults session and credentials to Session and Credential', async () => {
    const Account = createAccountModel()
    const app = createTestApp({
      models: { Account, Session, Credential }
    })
    const users = createUsers(Account, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      credentials: true,
      name: 'Dito',
      totp: { secret: 'totp secret' }
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      const account = await Account.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      const api = createApi({
        controllers: [
          defineController({ path: 'account', mixins: [users.defineActions()] })
        ],
        users,
        adapter: app.adapter
      })
      const client = createClient(api.fetch)
      const { status } = await client.post('/account/login', {
        username: 'ada',
        password: 'open sesame'
      })
      expect(status).toBe(200)
      expect(await Session.query().resultSize()).toBe(1)

      const totpRes = await client.post('/account/totp')
      const code = new TOTP({ secret: totpRes.data.secret }).generate()
      expect(
        (await client.post('/account/totp-confirm', { code })).status
      ).toBe(200)
      expect(await Credential.query().resultSize()).toBe(1)

      await Account.query().deleteById(account.id)
      expect(await Credential.query().resultSize()).toBe(0)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('prefers explicit session and credential models over defaults', async () => {
    const Account = createAccountModel()
    const app = createTestApp({
      models: {
        Account,
        Session,
        CustomSession,
        Credential,
        CustomCredential
      }
    })
    const users = createUsers(Account, {
      secrets: ['cookie secret'],
      session: { model: CustomSession, expiresAfter: '1h' },
      credentials: { model: CustomCredential },
      name: 'Dito',
      totp: { secret: 'totp secret' }
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      await Account.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      const api = createApi({
        controllers: [
          defineController({ path: 'account', mixins: [users.defineActions()] })
        ],
        users,
        adapter: app.adapter
      })
      const client = createClient(api.fetch)
      const { status } = await client.post('/account/login', {
        username: 'ada',
        password: 'open sesame'
      })
      expect(status).toBe(200)
      expect(await CustomSession.query().resultSize()).toBe(1)
      expect(await Session.query().resultSize()).toBe(0)

      const totpRes = await client.post('/account/totp')
      const code = new TOTP({ secret: totpRes.data.secret }).generate()
      expect(
        (await client.post('/account/totp-confirm', { code })).status
      ).toBe(200)
      expect(await CustomCredential.query().resultSize()).toBe(1)
      expect(await Credential.query().resultSize()).toBe(0)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('throws with a hint when default Session or Credential model is missing', async () => {
    const Account = createAccountModel()
    const app = createTestApp({ models: { Account } })
    try {
      expect(() =>
        createUsers(Account, {
          secrets: ['cookie secret'],
          session: { expiresAfter: '1h' }
        })
      ).toThrow(
        "No model 'Session': add one, or set `session.model` in `createUsers()`."
      )
      expect(() =>
        createUsers(Account, {
          secrets: ['cookie secret'],
          session: { model: CustomSession, expiresAfter: '1h' },
          credentials: true
        })
      ).toThrow(
        "No model 'Credential': add one, or set `credentials.model` in `createUsers()`."
      )
    } finally {
      await destroyTestApp(app)
    }
  })

  it('uses default Credential without auto-discovering custom CredentialMixin models, and drops credentialClass', async () => {
    const DefaultAccount = createAccountModel()
    expect('credentialClass' in DefaultAccount).toBe(false)

    // Without createUsers(), default `Credential` is used:
    const defaultApp = createTestApp({
      models: { Account: DefaultAccount, Credential }
    })
    await defaultApp.setup()
    await createTestDatabase(defaultApp)
    try {
      const account = await DefaultAccount.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      await Credential.query().insert({
        type: 'totp',
        userModel: DefaultAccount.name,
        userId: `${account.id}`,
        data: { secret: 'test' }
      })
      await DefaultAccount.query().deleteById(account.id)
      expect(await Credential.query().resultSize()).toBe(0)
    } finally {
      await destroyTestApp(defaultApp)
    }

    // Without createUsers(), a differently named CredentialMixin model is NOT
    // auto-discovered:
    const CustomAccount = createAccountModel()
    const customApp = createTestApp({
      models: { Account: CustomAccount, CustomCredential }
    })
    await customApp.setup()
    await createTestDatabase(customApp)
    try {
      const account = await CustomAccount.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      await CustomCredential.query().insert({
        type: 'totp',
        userModel: CustomAccount.name,
        userId: `${account.id}`,
        data: { secret: 'test' }
      })
      await CustomAccount.query().deleteById(account.id)
      expect(await CustomCredential.query().resultSize()).toBe(1)
    } finally {
      await destroyTestApp(customApp)
    }
  })

  it('enforces createUsers() minPasswordLength on writes, setPassword(), and password action, never at login', async () => {
    // 0. Without createUsers(), UserMixin keeps its own default minLength of 8:
    const Account = createAccountModel()
    const standaloneApp = createTestApp({ models: { Account } })
    await standaloneApp.setup()
    await createTestDatabase(standaloneApp)
    try {
      await expect(
        Account.query().insert({ username: 'short', password: 'x' })
      ).rejects.toMatchObject({
        status: 400,
        errors: { password: expect.any(Array) }
      })
    } finally {
      await destroyTestApp(standaloneApp)
    }

    // 1. Stricter minPasswordLength (12), including graph writes:
    class Staff extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true },
        groupId: { type: 'integer', nullable: true }
      }
    }
    class Group extends Model {
      declare id: number

      static override properties: ModelProperties = {
        name: { type: 'string' }
      }

      static override relations: ModelRelations = {
        staff: {
          relation: 'hasMany',
          from: 'Group.id',
          to: 'Staff.groupId',
          owner: true
        }
      }
    }
    const strictApp = createTestApp({
      models: { Staff, Group, Session }
    })
    const users = createUsers(Staff, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      minPasswordLength: 12
    })
    await strictApp.setup()
    await createTestDatabase(strictApp)
    try {
      // Seed pre-existing user with a 6-character password:
      const legacy = await Staff.query().insertAndFetch(
        Staff.fromJson(
          { username: 'legacy', hash: bcrypt.hashSync('secret', 10) },
          { trusted: true, skipValidation: true }
        )
      )
      const api = createApi({
        controllers: [
          defineController({
            path: 'account',
            mixins: [users.defineActions()]
          }),
          defineModelController({
            model: Staff,
            path: 'staff',
            authorize: true,
            actions: { 'post': true, 'patch :id': true }
          }),
          defineModelController({
            model: Group,
            path: 'groups',
            graph: true,
            authorize: true,
            actions: { post: true }
          })
        ],
        users
      })
      const client = createClient(api.fetch)
      // Login never checks minPasswordLength:
      expect(
        (
          await client.post('/account/login', {
            username: 'legacy',
            password: 'secret'
          })
        ).status
      ).toBe(200)
      // Auth password action rejects < 12 chars:
      expect(
        (await client.post('/account/password', { password: 'eleven11111' }))
          .status
      ).toBe(400)
      // Model POST & PATCH reject < 12 chars:
      expect(
        (
          await client.post('/staff', {
            username: 'new',
            password: 'eleven11111'
          })
        ).status
      ).toBe(400)
      expect(
        (
          await client.request('PATCH', `/staff/${legacy.id}`, {
            password: 'eleven11111'
          })
        ).status
      ).toBe(400)
      // Graph write through another model (`Group.staff`) enforces length:
      expect(
        (
          await client.post('/groups', {
            name: 'Editorial',
            staff: [{ username: 'nested-short', password: 'eleven11111' }]
          })
        ).status
      ).toBe(400)
      expect(
        (
          await client.post('/groups', {
            name: 'Editorial',
            staff: [{ username: 'nested-ok', password: 'twelve123456' }]
          })
        ).status
      ).toBe(201)
      // setPassword() rejects < 12 chars and accepts >= 12 chars:
      await expect(
        users.setPassword(legacy, 'eleven11111')
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        users.setPassword(legacy, 'twelve123456')
      ).resolves.toBeUndefined()
    } finally {
      await destroyTestApp(strictApp)
    }

    // 2. Two createUsers() on two user models (8 and 6), each per model:
    class Admin extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    class Customer extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const multiApp = createTestApp({ models: { Admin, Customer, Session } })
    createUsers(Admin, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      minPasswordLength: 8
    })
    createUsers(Customer, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      minPasswordLength: 6
    })
    expect(() =>
      createUsers(Customer, {
        secrets: ['cookie secret'],
        session: { expiresAfter: '1h' },
        minPasswordLength: 0
      })
    ).toThrow(/Invalid `minPasswordLength`/)
    await multiApp.setup()
    await createTestDatabase(multiApp)
    try {
      await expect(
        Admin.query().insert({ username: 'a1', password: 'six666' })
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        Admin.query().insert({ username: 'a2', password: 'eight888' })
      ).resolves.toBeTruthy()
      await expect(
        Customer.query().insert({ username: 'c1', password: 'five5' })
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        Customer.query().insert({ username: 'c2', password: 'six666' })
      ).resolves.toBeTruthy()
    } finally {
      await destroyTestApp(multiApp)
    }
  })

  it('throws when the user model is not registered with an adapter', () => {
    class Unregistered extends UserModel {
      declare id: number
    }
    expect(() =>
      createUsers(Unregistered, {
        secrets: ['cookie secret'],
        session: { expiresAfter: '1h' }
      })
    ).toThrow(
      `Unable to create users for 'Unregistered' before it is registered with an adapter.`
    )
  })

  it('isolates request transactions between two Objection adapters in createUserSource()', async () => {
    class MainUser extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    class LegacyUser extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const main = createObjectionAdapter({
      knex: createTestKnex(),
      models: { MainUser },
      deleteExpiredRecordsEvery: false
    })
    const legacy = createObjectionAdapter({
      knex: createTestKnex(),
      models: { LegacyUser },
      deleteExpiredRecordsEvery: false
    })
    const multiApp = new Application({
      config: { log: { silent: true } },
      adapters: { main, legacy }
    })
    const mainSource = main.createUserSource(MainUser)
    const legacySource = legacy.createUserSource(LegacyUser)
    try {
      const createTable = (knex: typeof main.knex, tableName: string) =>
        knex.schema.createTable(tableName, table => {
          table.increments('id').primary()
          table.string('username')
          table.string('hash')
          table.timestamp('lastLogin')
        })
      await createTable(main.knex, 'MainUser')
      await createTable(legacy.knex, 'LegacyUser')
      await multiApp.setup()

      const mainUser = await MainUser.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      const legacyUser = await LegacyUser.query().insertAndFetch({
        username: 'bob',
        password: 'open sesame'
      })

      const loginTime = new Date('2026-06-01T12:00:00.000Z')
      let caughtError: Error | undefined
      const hono = createHono()
      hono.route(
        '/',
        createApi({
          adapter: main,
          onError: ({ error }) => {
            caughtError = error
          },
          controllers: [
            defineController({
              path: 'sync',
              authorize: true,
              actions: {
                post: {
                  transacted: true,
                  handler: async () => {
                    // `mainSource` participates in `main`'s active transaction:
                    await mainSource.setLastLogin(mainUser, loginTime)
                    expect(
                      (await mainSource.findByUsername('ada'))?.lastLogin
                    ).toEqual(loginTime)
                    // `legacySource` ignores `main`'s transaction and uses its
                    // own DB:
                    const foundLegacy = await legacySource.findByUsername('bob')
                    expect(foundLegacy?.id).toBe(legacyUser.id)
                    await legacySource.setLastLogin(foundLegacy!, loginTime)
                    throw new Error('rollback main')
                  }
                }
              }
            })
          ]
        })
      )

      const response = await hono.request('/sync', { method: 'POST' })
      expect(response.status).toBe(500)
      expect(caughtError?.message).toBe('rollback main')

      // `main`'s write rolled back, while `legacy`'s write committed on its DB:
      expect((await MainUser.query().findById(mainUser.id))?.lastLogin).toBe(
        null
      )
      expect(
        (await LegacyUser.query().findById(legacyUser.id))?.lastLogin
      ).toEqual(loginTime)
    } finally {
      await main.knex.destroy()
      await legacy.knex.destroy()
    }
  })
})

describe('createUsers() settings owned by ObjectionAdapter', () => {
  it('throws at app.setup() when the user model omits its username property', async () => {
    class MissingUsername extends UserModel {
      declare id: number
    }
    const defaultApp = createTestApp({ models: { MissingUsername, Session } })
    createUsers(MissingUsername, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' }
    })
    try {
      await expect(defaultApp.setup()).rejects.toThrow(
        `Unknown property 'username' on user model 'MissingUsername'.`
      )
    } finally {
      await destroyTestApp(defaultApp)
    }

    class MissingEmail extends UserModel {
      declare id: number
      declare email: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const customApp = createTestApp({ models: { MissingEmail, Session } })
    createUsers(MissingEmail, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      properties: { username: 'email' }
    })
    try {
      await expect(customApp.setup()).rejects.toThrow(
        `Unknown property 'email' on user model 'MissingEmail'.`
      )
    } finally {
      await destroyTestApp(customApp)
    }
  })

  it('throws at app.setup() when the user model redeclares password', async () => {
    class OwnPasswordUser extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true },
        password: { type: 'string', computed: true, minLength: 4 }
      }
    }
    const app = createTestApp({ models: { OwnPasswordUser, Session } })
    createUsers(OwnPasswordUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      minPasswordLength: 12
    })
    try {
      await expect(app.setup()).rejects.toThrow(
        `Unable to redeclare 'password' on 'OwnPasswordUser': use ` +
        `\`minPasswordLength\` in \`createUsers()\`.`
      )
    } finally {
      await destroyTestApp(app)
    }
  })

  it('inherits parent createUsers() settings on subclasses', async () => {
    class BaseAccount extends UserModel {
      declare id: number
      declare email: string
      declare passwordHash: string
      declare loggedInAt: Date | null

      static override properties: ModelProperties = {
        email: { type: 'string', required: true }
      }
    }
    class StaffAccount extends BaseAccount {}
    class StaffCredential extends CredentialModel {
      declare id: number
    }
    const app = createTestApp({
      models: { BaseAccount, StaffAccount, StaffCredential, Session }
    })
    createUsers(BaseAccount, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      credentials: { model: StaffCredential },
      properties: {
        username: 'email',
        hash: 'passwordHash',
        lastLogin: 'loggedInAt'
      },
      minPasswordLength: 12
    })
    await app.setup()
    await createTestDatabase(app)
    await app.adapter.knex.schema.alterTable('StaffAccount', table => {
      table.dropColumn('password')
    })
    try {
      expect(StaffAccount.definition.properties.password.minLength).toBe(12)
      expect(StaffAccount.definition.properties).toHaveProperty('passwordHash')
      expect(StaffAccount.definition.properties).toHaveProperty('loggedInAt')
      await expect(
        StaffAccount.query().insert({
          email: 'ada@example.com',
          password: 'eleven11111'
        })
      ).rejects.toMatchObject({ status: 400 })
      const staff = await StaffAccount.query().insertAndFetch({
        email: 'ada@example.com',
        password: 'twelve123456'
      })
      expect(await staff.$verifyPassword('twelve123456')).toBe(true)
      await StaffCredential.query().insert({
        type: 'totp',
        userModel: StaffAccount.name,
        userId: `${staff.id}`,
        data: { secret: 'test' }
      })
      await StaffAccount.query().deleteById(staff.id)
      expect(await StaffCredential.query().resultSize()).toBe(0)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('throws when createUsers() is called twice for the same model', async () => {
    class DuplicateUser extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { DuplicateUser, Session } })
    createUsers(DuplicateUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' }
    })
    try {
      expect(() =>
        createUsers(DuplicateUser, {
          secrets: ['cookie secret'],
          session: { expiresAfter: '1h' }
        })
      ).toThrow(`Unable to create users for 'DuplicateUser' twice.`)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('uses properties.username without adding a default username property', async () => {
    class Customer extends UserModel {
      declare id: number
      declare email: string

      static override properties: ModelProperties = {
        email: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { Customer, Session } })
    const users = createUsers(Customer, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      properties: { username: 'email' },
      reconfirmAfter: 0
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      expect(Customer.definition.properties).not.toHaveProperty('username')
      expect(Customer.definition.properties).toHaveProperty('email')
      const ada = await Customer.query().insertAndFetch({
        email: 'ada@example.com',
        password: 'open sesame'
      })
      const api = createApi({
        users,
        controllers: [
          defineController({
            path: 'account',
            mixins: [users.defineActions()]
          }),
          defineModelController({
            path: 'customers',
            model: Customer,
            authorize: true,
            actions: { 'patch :id': true }
          })
        ]
      })
      const client = createClient(api.fetch)
      expect(
        (
          await client.post('/account/login', {
            username: 'ada@example.com',
            password: 'open sesame'
          })
        ).status
      ).toBe(200)
      expect(
        (
          await client.request('PATCH', `/customers/${ada.id}`, {
            email: 'lovelace@example.com'
          })
        ).status
      ).toBe(403)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('supports custom properties.hash on UserMixin and createUsers()', async () => {
    class CustomHashUser extends UserModel {
      declare id: number
      declare username: string
      declare passwordHash: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { CustomHashUser, Session } })
    const users = createUsers(CustomHashUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      properties: { hash: 'passwordHash' }
    })
    await app.setup()
    await createTestDatabase(app)
    await app.adapter.knex.schema.alterTable('CustomHashUser', table => {
      table.dropColumn('password')
    })
    try {
      expect(CustomHashUser.definition.properties).toHaveProperty(
        'passwordHash'
      )
      expect(CustomHashUser.definition.properties).not.toHaveProperty('hash')
      const user = await CustomHashUser.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      expect(user.passwordHash).toMatch(/^\$2[aby]\$10\$/)
      expect(user.password).toBeUndefined()
      expect(user.$toJson()).not.toHaveProperty('passwordHash')
      expect(await user.$verifyPassword('open sesame')).toBe(true)
      expect(() =>
        CustomHashUser.fromJson({
          username: 'bob',
          passwordHash: user.passwordHash
        })
      ).toThrow(`Unable to change 'passwordHash', change 'password' instead.`)

      const api = createApi({
        users,
        controllers: [
          defineController({
            path: 'account',
            mixins: [users.defineActions()]
          })
        ]
      })
      const client = createClient(api.fetch)
      expect(
        (
          await client.post('/account/login', {
            username: 'ada',
            password: 'open sesame'
          })
        ).status
      ).toBe(200)
      expect(
        (await client.post('/account/password', { password: 'new password' }))
          .status
      ).toBe(204)
      const updated = (await CustomHashUser.query().findById(user.id))!
      expect(await updated.$verifyPassword('new password')).toBe(true)
      expect(await updated.$verifyPassword('open sesame')).toBe(false)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('rejects a custom hash property redeclared without hidden', async () => {
    class ExposedHashUser extends UserModel {
      declare id: number

      static override properties: ModelProperties = {
        username: { type: 'string', required: true },
        passwordHash: { type: 'string' }
      }
    }
    const app = createTestApp({ models: { ExposedHashUser, Session } })
    createUsers(ExposedHashUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      properties: { hash: 'passwordHash' }
    })
    try {
      await expect(app.setup()).rejects.toThrow(
        "Unable to use 'passwordHash' of 'ExposedHashUser' without `hidden`."
      )
    } finally {
      await destroyTestApp(app)
    }
  })

  it('supports custom properties.lastLogin on UserMixin and createUsers()', async () => {
    class CustomLoginUser extends UserModel {
      declare id: number
      declare username: string
      declare loggedInAt: Date | null

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { CustomLoginUser, Session } })
    const users = createUsers(CustomLoginUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      properties: { lastLogin: 'loggedInAt' }
    })
    await app.setup()
    await createTestDatabase(app)
    try {
      expect(CustomLoginUser.definition.properties).toHaveProperty('loggedInAt')
      expect(CustomLoginUser.definition.properties).not.toHaveProperty(
        'lastLogin'
      )
      const user = await CustomLoginUser.query().insertAndFetch({
        username: 'ada',
        password: 'open sesame'
      })
      expect(user.loggedInAt).toBeNull()
      const api = createApi({
        users,
        controllers: [
          defineController({
            path: 'account',
            mixins: [users.defineActions()]
          })
        ]
      })
      const client = createClient(api.fetch)
      expect(
        (
          await client.post('/account/login', {
            username: 'ada',
            password: 'open sesame'
          })
        ).status
      ).toBe(200)
      const updated = (await CustomLoginUser.query().findById(user.id))!
      expect(updated.loggedInAt).toBeInstanceOf(Date)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('sets minPasswordLength directly on the UserMixin password property', async () => {
    class StrictUser extends UserModel {
      declare id: number
      declare username: string

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { StrictUser, Session } })
    createUsers(StrictUser, {
      secrets: ['cookie secret'],
      session: { expiresAfter: '1h' },
      minPasswordLength: 12
    })
    await app.setup()
    try {
      expect(StrictUser.definition.properties.password.minLength).toBe(12)
      expect(StrictUser.jsonSchema.properties.password.minLength).toBe(12)
    } finally {
      await destroyTestApp(app)
    }
  })

  it('throws when createUsers() is called after app.setup()', async () => {
    class LateUser extends UserModel {
      declare id: number

      static override properties: ModelProperties = {
        username: { type: 'string', required: true }
      }
    }
    const app = createTestApp({ models: { LateUser, Session } })
    await app.setup()
    try {
      expect(() =>
        createUsers(LateUser, {
          secrets: ['cookie secret'],
          session: { expiresAfter: '1h' }
        })
      ).toThrow(
        `Unable to create users for 'LateUser' after it has been set up.`
      )
    } finally {
      await destroyTestApp(app)
    }
  })
})
