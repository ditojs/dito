import type { Credentials } from './credentials.ts'
import { login, setPassword, verifyLogin } from './passwords.ts'
import {
  createSessions,
  type CreateSessionsOptions,
  type SessionStore
} from './sessions.ts'
import {
  defineUserActions,
  type DefineUserActionsOptions
} from './userActions.ts'
import type { AuthUser, UserSource } from './users.ts'

type UserClass<U> = new (...args: any[]) => U

// The part of an ORM's adapter that stores users, such as
// `createObjectionAdapter(app)`, with the model classes of the ORM and its
// way to say which users to find.
export interface UsersAdapter<Find = any> {
  createSessionStore(): SessionStore
  createUserSource(model: any, find?: Find): UserSource<any>
  createCredentials(model: any): Credentials
}

export interface CreateUsersOptions<Find = any>
  extends Pick<CreateSessionsOptions, 'secrets'> {
  adapter: UsersAdapter<Find>
  // The users that log in and have sessions, and what is loaded of them:
  find?: Find
  session: Pick<
    CreateSessionsOptions,
    'cookieName' | 'expiresAfter' | 'secure'
  >
}

export type Users<U extends AuthUser = any> = ReturnType<typeof createUsers<U>>

// One kind of users of an app: a model with its sessions and credentials.
export function createUsers<U extends AuthUser, Find = any>(
  model: UserClass<U>,
  { adapter, find, secrets, session }: CreateUsersOptions<Find>
) {
  const source: UserSource<U> = adapter.createUserSource(model, find)
  const credentials = adapter.createCredentials(model)
  const sessions = createSessions({
    ...session,
    store: adapter.createSessionStore(),
    secrets,
    source
  })

  return {
    findById: source.findById,
    findByUsername: source.findByUsername,
    verifyLogin: (username: unknown, password: unknown) =>
      verifyLogin(source, username, password),
    login: (user: U) => login(source, user),
    setPassword: (user: U, password: string) =>
      setPassword(source, user, password),
    middleware: sessions.middleware,
    getUser: sessions.getUser,
    readSignedCookie: sessions.readSignedCookie,
    setSignedCookie: sessions.setSignedCookie,
    deleteSignedCookie: sessions.deleteSignedCookie,

    // The login, session and security actions, for a controller of their own.
    defineActions(options: DefineUserActionsOptions<U> = {}) {
      return defineUserActions<U>({ ...options, source, credentials, secrets })
    }
  }
}
