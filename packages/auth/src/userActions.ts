import type { Context } from 'hono'
import { z } from 'zod'
import { isFunction, mapValues, parseDuration } from '@ditojs/utils'
import {
  defineAction,
  defineMixin,
  HttpError,
  type Actions,
  type ActionSettings,
  type RequestContext
} from '@ditojs/server'
import { extendContext } from '@ditojs/server/internal'
import { createAuthError, authenticationTimeout } from './authentication.ts'
import type { Credential, Credentials } from './credentials.ts'
import { limitAttempts, type LimitOptions } from './loginLimits.ts'
import { createPasskeys, type PasskeysOptions } from './passkeys.ts'
import {
  createPasswordReset,
  type PasswordResetOptions
} from './passwordReset.ts'
import { login, setPassword, verifyLogin } from './passwords.ts'
import { getPasswordFingerprint, getSession } from './sessions.ts'
import { createTotp, type TotpOptions } from './totp.ts'
import {
  getUserHash,
  getUserIdentifier,
  parseUserIdentifier,
  type AuthUser,
  type UserSource
} from './users.ts'

// The login, session and security actions of the admin. The app adds CSRF
// protection.

export interface DefineUserActionsOptions<U extends AuthUser>
  extends LimitOptions {
  // The name that browsers and authenticator apps show, such as the app's
  // name. Passkeys and TOTP need it.
  name?: string
  // `true` enables passkeys with the default options.
  passkeys?: boolean | PasskeysOptions
  totp?: TotpOptions
  passwordReset?: PasswordResetOptions<U>
  confirmedAccess?: {
    // How long logins and confirmations confirm the access, in milliseconds or
    // as a duration such as `'24h'`, ten minutes by default.
    expiresAfter?: number | string
  }
  // Minimum length for new passwords, never checked at login. Without it, the
  // user source enforces its own minimum.
  minPasswordLength?: number
  afterLogin?: (context: RequestContext & { user: U }) => unknown
}

interface UserActionsOptions<U extends AuthUser>
  extends DefineUserActionsOptions<U> {
  source: UserSource<U>
  credentials: Credentials | null
  secrets: string[]
}

const anyData = z.record(z.string(), z.unknown())

export function defineUserActions<U extends AuthUser>({
  source,
  credentials,
  secrets,
  name,
  minPasswordLength,
  limitLogins,
  confirmedAccess,
  afterLogin,
  ...options
}: UserActionsOptions<U>) {
  const passwordField =
    minPasswordLength !== undefined
      ? createPasswordSchema(minPasswordLength)
      : createRequiredString('password')
  const confirmationDuration = parseDuration(
    confirmedAccess?.expiresAfter ?? '10m'
  )
  const passkeyOptions = options.passkeys === true ? {} : options.passkeys
  const passkeys = passkeyOptions
    ? createPasskeys({ ...passkeyOptions, name, credentials })
    : null
  const totp = options.totp
    ? createTotp({ ...options.totp, name, source, credentials })
    : null
  const passwordReset = options.passwordReset
    ? createPasswordReset({ ...options.passwordReset, secrets, source })
    : null
  const checkAuthentication = async (c: Context) => {
    const user = await getSession(c).getUser<U>()
    if (!user) throw createAuthError('Unauthorized Access')
    return user
  }

  const checkConfirmedAccess = (c: Context) =>
    getSession(c).checkConfirmedAccess<U>()

  // Users with TOTP need a code. Without the TOTP feature, they get the error
  // of a wrong password, which doesn't reveal that the password was right.
  const hasTotp = async (user: U) =>
    !!(await credentials?.findFirst(user, 'totp'))

  // The app has users with TOTP, but not its option:
  const reportMissingTotp = (context: RequestContext) =>
    context.onError(
      extendContext(context, {
        error: new Error(
          'Unable to authenticate users with TOTP without the `totp` option.'
        )
      })
    )

  const completeLogin = async (context: RequestContext, user: U) => {
    await login(source, user)
    const session = getSession(context)
    delete session.value.pendingLogin
    delete session.value.pendingTotp
    delete session.value.registrationChallenge
    delete session.value.authenticationChallenge
    try {
      session.confirmAccess(user, confirmationDuration)
      await afterLogin?.(extendContext(context, { user }))
      return { user }
    } catch (error) {
      // A failed login leaves no user in the session.
      session.logout()
      throw error
    }
  }

  // Resolve to the user of the passkey that signed the session's challenge.
  const verifyPasskey = async (c: Context, response: any) => {
    const key = response?.id
    const credential =
      typeof key === 'string' && credentials
        ? await credentials.findByKey('passkey', key)
        : null
    const user = credential
      ? await source.findById(credential.userId)
      : null
    await passkeys!.verifyAuthentication(c, user ? credential : null, response)
    return user!
  }

  const actions: { [key in keyof Actions]: Exclude<Actions[key], true> } = {
    'post login': defineAction({
      data: anyData,
      handler: async context => {
        const { username, password } = context.data
        if (!username || !password) {
          throw createAuthError('Missing credentials', 400)
        }
        const user = await verifyLogin(source, username, password, {
          limitLogins
        })
        if (!user) throw createAuthError('Password or username is incorrect')
        if (await hasTotp(user)) {
          if (!totp) {
            await reportMissingTotp(context)
            throw createAuthError('Password or username is incorrect')
          }
          // The login completes with a code, through `POST login-code`.
          const session = getSession(context)
          session.value.pendingLogin = {
            user: getUserIdentifier(source, user),
            passwordFingerprint: getPasswordFingerprint(
              getUserHash(source, user)
            ),
            expires: Date.now() + authenticationTimeout
          }
          session.regenerate()
          return { codeRequired: true }
        }
        return completeLogin(context, user)
      }
    }),

    'post logout': context => {
      const session = getSession(context)
      // Leave anonymous sessions and what they hold alone:
      if (session.value.passport || session.value.pendingLogin) {
        session.logout()
      }
    },

    // The logged-in user. Without a login, the answer is empty.
    'get self': async context => (
      (await getSession(context).getUser<U>()) ?? undefined
    ),

    // What the admin offers, also before the login:
    'get capabilities': () => ({
      hasPasskeys: !!passkeys,
      hasTotp: !!totp,
      hasPasswordChange: true,
      hasPasswordReset: !!passwordReset
    }),

    // Confirms the access of the logged-in user with the password, and the
    // code of users with TOTP, or with a passkey.
    'post confirm-access': defineAction({
      data: anyData,
      handler: async context => {
        const { password, code, passkey } = context.data
        const user = await checkAuthentication(context)
        if (passkeys && passkey) {
          // The passkeys of other users verify too, but don't confirm.
          const passkeyUser = await verifyPasskey(context, passkey)
          if (
            getUserIdentifier(source, passkeyUser) !==
            getUserIdentifier(source, user)
          ) {
            throw createAuthError('Passkey is incorrect')
          }
        } else if (
          !(await limitAttempts(
            source,
            source.getUsername(user),
            { limitLogins },
            () => source.verifyPassword(user, password)
          ))
        ) {
          throw createAuthError('Password is incorrect')
        } else if (await hasTotp(user)) {
          if (!totp) {
            await reportMissingTotp(context)
            throw createAuthError('Password is incorrect')
          }
          if (!code) return { codeRequired: true }
          await totp.verifyCode(context, user, code)
        }
        getSession(context).confirmAccess(user, confirmationDuration)
      }
    }),

    'post password': defineAction({
      data: z.object({ password: passwordField }),
      handler: async context => {
        const user = await checkConfirmedAccess(context)
        await setPassword(source, user, context.data.password)
      }
    }),

    ...(passwordReset && {
      // Responds the same way whether the user exists or not, so that the
      // response doesn't reveal which usernames exist.
      'post password-reset': defineAction({
        data: z.object({ username: createRequiredString('username') }),
        handler: async context => {
          const user = await source.findByUsername(context.data.username)
          if (user) passwordReset.sendLink(context, user)
        }
      }),

      // The new hash ends the link and the user's other sessions. Their
      // passkeys go too, as someone else may have added one. TOTP stays, as the
      // link doesn't replace the second factor:
      'post password-reset-confirm': defineAction({
        data: z.object({
          token: createRequiredString('token'),
          password: passwordField
        }),
        handler: async ({ data }) => {
          const user = await passwordReset.findUser(data.token)
          if (!user) throw createAuthError('Invalid or expired token', 400)
          await setPassword(source, user, data.password)
          await credentials?.delete(user, 'passkey')
        }
      })
    }),

    ...(passkeys && credentials && {
        'post passkey-login-options': context =>
          passkeys.createAuthenticationOptions(context),

        'post passkey-login': defineAction({
          data: anyData,
          handler: async context =>
            completeLogin(context, await verifyPasskey(context, context.data))
        }),

        'get passkeys': async context => {
          const user = await checkAuthentication(context)
          const list = await credentials.list(user, 'passkey')
          return list.map(toPasskey)
        },

        'post passkey-options': async context => {
          const user = await checkConfirmedAccess(context)
          return passkeys.createRegistrationOptions(
            context,
            source.getUsername(user),
            await credentials.list(user, 'passkey')
          )
        },

        'post passkeys': defineAction({
          data: anyData,
          handler: async context => {
            const user = await checkConfirmedAccess(context)
            const credential = await passkeys.verifyRegistration(
              context,
              user,
              context.data
            )
            return toPasskey(credential)
          }
        }),

        'delete passkeys/:id': async context => {
          const user = await checkConfirmedAccess(context)
          const count = await credentials.delete(
            user,
            'passkey',
            context.params.id
          )
          if (count === 0) throw new HttpError(404)
        }
      }),

    ...(totp && credentials && {
        // The second step of the password logins of users with TOTP, with a
        // TOTP code or a backup code.
        'post login-code': defineAction({
          data: anyData,
          handler: async context => {
            const session = getSession(context)
            const { pendingLogin } = session.value
            const parsed = parseUserIdentifier(pendingLogin?.user)
            if (!(
              parsed?.name === source.name && pendingLogin!.expires > Date.now()
            )) {
              throw createAuthError('Missing or expired login', 400)
            }
            const user = await source.findById(parsed.id)
            // The password of the first step has to be the current one still:
            if (
              !user ||
              pendingLogin!.passwordFingerprint !==
              getPasswordFingerprint(getUserHash(source, user))
            ) {
              throw createAuthError('Code is incorrect')
            }
            await totp.verifyCode(context, user, context.data.code)
            return completeLogin(context, user)
          }
        }),

        'get totp': async context => {
          const user = await checkAuthentication(context)
          const credential = await credentials.findFirst(user, 'totp')
          return {
            enabled: !!credential,
            backupCodes: credential?.data.backupCodes.length ?? 0
          }
        },

        'post totp': async context => {
          const user = await checkConfirmedAccess(context)
          if (await hasTotp(user)) {
            throw createAuthError('TOTP is already set up', 409)
          }
          return totp.createSecret(context, user)
        },

        'post totp-confirm': defineAction({
          data: anyData,
          handler: async context => {
            const user = await checkConfirmedAccess(context)
            const backupCodes = await totp.confirmSecret(
              context,
              user,
              context.data.code
            )
            // The backup codes are stored hashed, so users see them only here.
            return { backupCodes }
          }
        }),

        'delete totp': async context => {
          const user = await checkConfirmedAccess(context)
          await credentials.delete(user, 'totp')
        }
      })
  }

  // Each handler checks the login and confirmed access that it needs, and
  // TOTP opens a transaction of its own, so failed codes stay counted when the
  // request fails. Each action states this itself, as the settings of a
  // controller replace those of its mixins:
  const settings: ActionSettings = { authorize: true, transacted: false }
  return defineMixin({
    actions: mapValues(actions, action => ({
      ...(isFunction(action) ? { handler: action } : action),
      ...settings
    }))
  })
}

function createRequiredString(name: string) {
  const error = `The ${name} is required.`
  return z.string({ error }).min(1, error)
}

function createPasswordSchema(minLength: number) {
  return createRequiredString('password').pipe(
    z
      .string()
      .min(
        minLength,
        `must be at least ${
          minLength === 1 ? 'one character' : `${minLength} characters`
        } long`
      )
  )
}

function toPasskey({ id, name, createdAt, lastUsedAt }: Credential) {
  return { id, name, createdAt, lastUsedAt }
}
