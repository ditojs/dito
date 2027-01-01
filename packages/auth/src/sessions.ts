import { createHash, randomUUID } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { getContext, tryGetContext } from 'hono/context-storage'
import {
  deleteCookie,
  getSignedCookie,
  setSignedCookie as setHonoSignedCookie
} from 'hono/cookie'
import type { CookieOptions } from 'hono/utils/cookie'
import { isEmpty, isString, parseDuration } from '@ditojs/utils'
import type { DitoEnv } from '@ditojs/server'
import { createAuthError } from './authentication.ts'
import {
  getUserHash,
  getUserIdentifier,
  parseUserIdentifier,
  type AuthUser,
  type UserSource
} from './users.ts'

// Stored sessions, with their id in a signed cookie.

declare module '@ditojs/server' {
  interface DitoVariables {
    session: Session
  }
}

// The stored sessions of all sources. The package of an ORM implements it,
// outside of the request's transaction, as sessions load before and save after
// the actions, also after failed ones.
export interface SessionStore {
  // Resolves to null for sessions that don't exist or that expired.
  find(id: string): Promise<SessionValue | null>
  insert(id: string, value: SessionValue, expiresAt: Date): Promise<void>
  // Resolves to whether the session still exists.
  update(id: string, value: SessionValue, expiresAt: Date): Promise<boolean>
  delete(id: string): Promise<void>
}

export interface CreateSessionsOptions<U extends AuthUser = any> {
  store: SessionStore
  // The secrets that sign the cookie. The first one signs, and all of them
  // verify, so secrets can rotate.
  secrets: string[]
  // The cookie name. By default, the source's lowercased name and `.sess`,
  // such as `admin.sess`.
  cookieName?: string
  // In milliseconds or as a duration such as `'24h'`.
  expiresAfter: number | string
  // Whether browsers only send the cookies over HTTPS. By default, if the
  // request is one, which apps behind a proxy only know with the `proxy` of
  // `createHono()`.
  secure?: boolean
  // The source of the users that log in to these sessions.
  source: UserSource<U>
}

// The options with `cookieName` set and `expiresAfter` parsed.
interface SessionOptions extends CreateSessionsOptions {
  cookieName: string
  expiresAfter: number
}

// The value of a session, stored as JSON. The app may add its own keys.
export interface SessionValue {
  [key: string]: any
  // The user and the fingerprint of their password.
  passport?: { user: string; passwordFingerprint: string | null }
  confirmedAccess?: { user: string; expires: number }
  pendingLogin?: {
    user: string
    passwordFingerprint: string | null
    expires: number
  }
}

interface LoadedSession {
  id: string | null
  value: SessionValue
}

// What apps use of the session of a request.
export type Session = Pick<
  RequestSession,
  | 'value'
  | 'login'
  | 'logout'
  | 'getUser'
  | 'refreshFingerprint'
  | 'checkConfirmedAccess'
>

// The session of a request. Handlers change `value` in place.
export class RequestSession {
  value: SessionValue
  #c: Context
  #id: string | null
  #options: SessionOptions
  // The value as loaded, to tell whether it changed.
  #loadedJson: string
  #regenerating = false
  #destroying = false
  #user: Promise<AuthUser | null> | null = null

  constructor(
    c: Context,
    { id, value }: LoadedSession,
    options: SessionOptions
  ) {
    this.value = value
    this.#c = c
    this.#id = id
    this.#options = options
    this.#loadedJson = JSON.stringify(value)
  }

  // Give the session a new id when it's saved, against session fixation.
  regenerate() {
    this.#regenerating = true
  }

  get source() {
    return this.#options.source
  }

  login(user: AuthUser) {
    this.value.passport = {
      user: getUserIdentifier(this.source, user),
      passwordFingerprint: getPasswordFingerprint(
        getUserHash(this.source, user)
      )
    }
    delete this.value.confirmedAccess
    this.#regenerating = true
    this.#destroying = false
    this.#user = Promise.resolve(user)
  }

  // Clear the whole session, not just the user.
  logout() {
    this.value = {}
    this.#destroying = true
    this.#user = null
  }

  // The user of the session, once per request.
  getUser<U extends AuthUser = any>(): Promise<U | null> {
    this.#user ??= this.#findUser()
    return this.#user as Promise<U | null>
  }

  async #findUser() {
    const { source } = this
    const { passport } = this.value
    const parsed = parseUserIdentifier(passport?.user)
    if (!passport || parsed?.name !== source.name) return null
    const user: AuthUser | null = await source.findById(parsed.id)
    if (
      user &&
      passport.passwordFingerprint ===
      getPasswordFingerprint(getUserHash(source, user))
    ) {
      return user
    }
    // The user doesn't exist, or changed the password since the login.
    delete this.value.passport
    return null
  }

  // Keep the session of the request after the user changed the password,
  // while the user's other sessions end. Users of other sources have their
  // own sessions.
  refreshFingerprint(sourceName: string, user: AuthUser) {
    const { source } = this
    const { passport } = this.value
    if (
      sourceName === source.name &&
      passport?.user === getUserIdentifier(source, user)
    ) {
      passport.passwordFingerprint = getPasswordFingerprint(
        getUserHash(source, user)
      )
    }
  }

  confirmAccess(user: AuthUser, duration: number) {
    this.value.confirmedAccess = {
      user: getUserIdentifier(this.source, user),
      expires: Date.now() + duration
    }
  }

  // Resolve to the user, or throw 401 without a login, and 403 with
  // `confirmationRequired` without confirmed access, which makes the admin
  // confirm the access and send the request again.
  async checkConfirmedAccess<U extends AuthUser = any>() {
    const user = await this.getUser<U>()
    if (!user) throw createAuthError('Unauthorized Access')
    const { confirmedAccess } = this.value
    if (!(
      confirmedAccess?.user === getUserIdentifier(this.source, user) &&
      confirmedAccess.expires > Date.now()
    )) {
      throw createAuthError('Confirmation required', 403, {
        confirmationRequired: true
      })
    }
    return user
  }

  // Save the session and set the cookie, if anything changed.
  async commit() {
    const { store, secrets, cookieName, expiresAfter, secure } = this.#options
    const c = this.#c
    let id = this.#id
    if (c.error) {
      // Roll back new logins, confirmed access and password fingerprints on
      // failed requests, while keeping invalidated passports removed:
      const loaded: SessionValue = JSON.parse(this.#loadedJson)
      if (this.value.passport) {
        if (loaded.passport) this.value.passport = loaded.passport
        else delete this.value.passport
      }
      if (this.value.confirmedAccess) {
        if (loaded.confirmedAccess) {
          this.value.confirmedAccess = loaded.confirmedAccess
        } else {
          delete this.value.confirmedAccess
        }
      }
    }
    if (this.#destroying) {
      if (id) await store.delete(id)
      deleteCookie(c, cookieName, { secure: isSecure(c, secure) })
      return
    }
    if (this.#regenerating && id) {
      await store.delete(id)
      id = null
    }
    const hasChanged = (
      JSON.stringify(this.value) !== this.#loadedJson ||
      this.#regenerating
    )
    if (!hasChanged || (!id && isEmpty(this.value))) return
    const expires = new Date(Date.now() + expiresAfter)
    if (id) {
      // A session that a parallel request ended stays ended, and its cookie
      // as it is, as a parallel login may have replaced it:
      if (!(await store.update(id, this.value, expires))) return
    } else {
      id = randomUUID()
      await store.insert(id, this.value, expires)
    }
    await setHonoSignedCookie(
      c,
      cookieName,
      id,
      getCookieKey(secrets[0], cookieName),
      {
        ...getCookieDefaults(c, secure),
        expires
      }
    )
  }
}

// Hono signs only the value of a cookie, so each cookie gets its own key: the
// name leads, as a cookie name can't contain a newline, and a signed value
// then doesn't verify under another name.
function getCookieKey(secret: string, name: string) {
  return `${name}\n${secret}`
}

export function createSessions<U extends AuthUser>(
  options: CreateSessionsOptions<U>
) {
  const {
    store,
    secrets,
    source,
    secure,
    cookieName = `${source.name.toLowerCase()}.sess`
  } = options
  const sessionOptions = {
    ...options,
    cookieName,
    expiresAfter: parseDuration(options.expiresAfter)
  }
  if (secrets.length === 0) {
    throw new Error('Unable to sign cookies without secrets.')
  }
  // Secrets of missing environment variables are undefined or empty:
  if (!secrets.every(secret => isString(secret) && secret)) {
    throw new Error('Unable to sign cookies with empty or missing secrets.')
  }

  // The value of a cookie that one of `secrets` signed, or null.
  async function readCookie(c: Context, name: string) {
    for (const secret of secrets) {
      const value = await getSignedCookie(c, getCookieKey(secret, name), name)
      if (value) return value
    }
    return null
  }

  // The session of the request's cookie, if it hasn't expired.
  async function load(c: Context): Promise<LoadedSession> {
    const id = await readCookie(c, cookieName)
    const value = id ? await store.find(id) : null
    return value ? { id, value } : { id: null, value: {} }
  }

  // The Hono middleware, which runs before the API, as `app.use()`. An action
  // can run it too, with `c.var.session` as another user's session up to the
  // end of the action. The previous session comes back after that.
  const middleware: MiddlewareHandler = async (c, next) => {
    const previous = c.var.session
    const session = new RequestSession(c, await load(c), sessionOptions)
    c.set('session', session)
    try {
      await next()
    } finally {
      c.set('session', previous)
      // Save also when the action throws, so used challenges and codes stay
      // used:
      await session.commit()
    }
  }

  return {
    middleware,

    // The app's own cookies, in the running request:
    readSignedCookie: (name: string) => readCookie(getContext(), name),

    // Set a cookie with the defaults of the session's cookie, which also ends
    // with the session's lifetime:
    setSignedCookie(name: string, value: string, options?: CookieOptions) {
      const c = getContext()
      return setHonoSignedCookie(
        c,
        name,
        value,
        getCookieKey(secrets[0], name),
        {
          ...getCookieDefaults(c, secure),
          expires: new Date(Date.now() + sessionOptions.expiresAfter),
          ...options
        }
      )
    },

    // Cookies with their own `path` or `domain` need these in `options` too.
    deleteSignedCookie(name: string, options?: CookieOptions) {
      const c = getContext()
      deleteCookie(c, name, { secure: isSecure(c, secure), ...options })
    },

    // The session's user, for `createApi()` and `createAdmin()`.
    getUser: (c: Context) => getSession(c).getUser<U>()
  }
}

// The session of the request, from the middleware of `createSessions()`.
export function getSession(c: Context) {
  const { session } = c.var
  if (!session) {
    throw new Error('Unable to use sessions without their middleware.')
  }
  return session as RequestSession
}

// The session of the running request, if there is one.
export function findSession() {
  return tryGetContext<DitoEnv>()?.var.session as RequestSession | undefined
}

// The session of the running request.
export function useSession(): Session {
  return getSession(getContext())
}

function isSecure(c: Context, secure?: boolean) {
  return secure ?? new URL(c.req.url).protocol === 'https:'
}

function getCookieDefaults(c: Context, secure?: boolean): CookieOptions {
  return { sameSite: 'Lax', secure: isSecure(c, secure), httpOnly: true }
}

// Sessions keep a hash of the password hash, so a password change ends the
// other sessions of the user.
export function getPasswordFingerprint(hash: string | null | undefined) {
  return hash ? createHash('sha256').update(hash).digest('base64url') : null
}
