import { defineMixin, type ApiAdapter, type User } from '@ditojs/server'
import { setControllerAdapter } from '@ditojs/server/internal'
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

// The model of the users, as the adapter knows it: a class whose instances
// are the users, or a model of a table whose rows are:
type UserModel<U extends AuthUser, Find = any> = (
  | (new (...args: any[]) => U)
  | { readonly table: { readonly $inferSelect: U } }
  // Models of tables whose rows TypeScript can't tell, with users as they are:
  | { readonly table: unknown }
) & {
  readonly adapter?: UsersAdapter<Find>
  readonly name?: string
}

// What `resolveId` and `authorize` of model controllers read:
interface ModelContext {
  model?: unknown
  user: User | null
  id?: unknown
}

// The part of an ORM's adapter that stores users, such as
// `createObjectionAdapter()`, with the model classes of the ORM and its
// way to say which users to find.
export interface UsersAdapter<Find = any> extends ApiAdapter {
  createSessionStore(model?: any): SessionStore
  createUserSource(
    model: any,
    find?: Find,
    options?: UserSourceOptions
  ): UserSource<any>
  createCredentials(model: any, credentialModel?: any): Credentials
}

export interface CreateUsersOptions<U extends AuthUser = any, Find = any>
  extends Pick<CreateSessionsOptions, 'secrets'>, DefineUserActionsOptions<U> {
  // The users that log in and have sessions, and what is loaded of them:
  find?: Find
  session: Pick<
    CreateSessionsOptions,
    'cookieName' | 'expiresAfter' | 'secure'
  > & {
    // The model that stores the sessions, by default the model named `Session`.
    model?: any
  }
  // The credentials of the users, which passkeys and TOTP need. `true` uses
  // the model named `Credential`.
  credentials?:
    | boolean
    | {
        // The model that stores the credentials.
        model?: any
      }
  // The properties of the users that hold their username, the hash of their
  // password and the time of their last login, by default `'username'`,
  // `'hash'` and `'lastLogin'`:
  properties?: {
    username?: keyof U & string
    hash?: string
    lastLogin?: string
  }
  // Minimum length for new passwords, checked on model writes, `setPassword()`
  // of the built-in adapters, and password change/reset actions, never at
  // login. Defaults to 8 on the built-in adapters; a custom `UserSource`
  // validates its own passwords.
  minPasswordLength?: number
  confirmedAccess?: DefineUserActionsOptions<U>['confirmedAccess'] & {
    // Further properties of the users whose changes need confirmed access in
    // model controllers, as those of the password, the username and `roles` do:
    propertyChanges?: (keyof U & string)[]
  }
}

type UserSourceOptions = Pick<
  CreateUsersOptions,
  'properties' | 'minPasswordLength' | 'confirmedAccess'
>

export type Users<U extends AuthUser = any> = ReturnType<typeof createUsers<U>>

// One kind of users of an app: a model with its sessions and credentials.
export function createUsers<U extends AuthUser = AuthUser, Find = any>(
  model: UserModel<U, Find>,
  {
    find,
    secrets,
    session: { model: sessionModel, ...session },
    credentials: credentialsOptions,
    properties,
    minPasswordLength,
    confirmedAccess,
    limitLogins,
    ...options
  }: CreateUsersOptions<U, Find>
) {
  const { adapter } = model
  if (!adapter) {
    throw new Error(
      `Unable to create users for '${
        model.name || 'model'
      }' before it is registered with an adapter.`
    )
  }
  if (
    minPasswordLength !== undefined &&
    (!Number.isInteger(minPasswordLength) || minPasswordLength < 1)
  ) {
    throw new Error(
      `Invalid \`minPasswordLength\`: ${
        minPasswordLength
      }. Expected a positive integer.`
    )
  }
  if ('reconfirmAfter' in options) {
    throw new Error(
      'Unsupported option `reconfirmAfter`: use `confirmedAccess.expiresAfter`.'
    )
  }
  const store = adapter.createSessionStore(sessionModel)
  const source: UserSource<U> = adapter.createUserSource(model, find, {
    properties,
    minPasswordLength,
    confirmedAccess
  })
  const credentials = credentialsOptions
    ? adapter.createCredentials(
        model,
        credentialsOptions === true ? undefined : credentialsOptions.model
      )
    : null
  const sessions = createSessions({
    ...session,
    store,
    secrets,
    source
  })

  return setControllerAdapter(
    {
      findById: source.findById,
      findByUsername: source.findByUsername,
      verifyLogin: (username: unknown, password: unknown) =>
        verifyLogin(source, username, password, { limitLogins }),
      login: (user: U) => login(source, user),
      setPassword: (user: U, password: string) =>
        setPassword(source, user, password),
      middleware: sessions.middleware,
      getUser: sessions.getUser,
      readSignedCookie: sessions.readSignedCookie,
      setSignedCookie: sessions.setSignedCookie,
      deleteSignedCookie: sessions.deleteSignedCookie,

      // The login, session and security actions, for a controller of their own.
      // In model controllers of these users, `self` is the logged-in user.
      defineActions() {
        return defineMixin({
          ...defineUserActions<U>({
            ...options,
            source,
            credentials,
            secrets,
            minPasswordLength,
            confirmedAccess,
            limitLogins
          }),
          resolveId: ({ model: controllerModel, user, id }: ModelContext) =>
            controllerModel === model && id === 'self' ? user?.id : id
        })
      },

      // Authorizes the logged-in user for their own record, in model
      // controllers of these users:
      isSelf: (context: ModelContext): context is { user: U } => (
        context.model === model &&
        !!context.user &&
        context.id === context.user.id
      )
    },
    () => adapter
  )
}
