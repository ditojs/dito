# Auth

```js
import { createUsers, useSession } from '@ditojs/auth'
```

`@ditojs/auth` adds users and sessions to the APIs of `@ditojs/server`: stored
sessions with their id in a signed cookie, and the actions of logins, confirmed
access, password changes and resets, passkeys and TOTP. See
[Users and sessions](../../guide/server/users.md) for the concepts and
examples; this page lists the members.

| Export                                      | Description                                                  |
| ------------------------------------------- | ------------------------------------------------------------ |
| [`createUsers()`](#createusers)             | Sets up one kind of users on a model.                        |
| [`useSession()`](#usesession)               | The session of the running request.                          |
| [`CreateUsersOptions`](#createusersoptions) | _Type._ The options of `createUsers()`.                      |
| [`Users`](#users)                           | _Type._ The result of `createUsers()`.                       |
| [`Session`](#session)                       | _Type._ The session of a request.                            |
| [`AuthUser`](#authuser)                     | _Type._ What the package reads of users.                     |
| [`UsersAdapter`](#usersadapter)             | _Type._ The part of an ORM's adapter that stores users.      |
| [`UserSource`](#usersource)                 | _Type._ The users of one kind, as the adapter provides them. |
| [`SessionStore`](#sessionstore)             | _Type._ The stored sessions.                                 |
| [`Credentials`](#credentials)               | _Type._ The stored passkeys and TOTP secrets.                |
| [`Credential`](#credential)                 | _Type._ One of them.                                         |

## createUsers()

```js
const users = createUsers(User, {
  secrets: [process.env.SESSION_SECRET],
  session: { expiresAfter: '24h' },
  credentials: true,
  name: 'Bookshop',
  passkeys: true,
  totp: { secret: process.env.TOTP_SECRET },
  passwordReset: {
    confirmUrl: 'https://example.com/admin/#password-reset={token}',
    send: ({ user, url }) => sendPasswordResetEmail(user, url)
  }
})
```

Sets up one kind of users: a model with its sessions and credentials. The
[`UsersAdapter`](#usersadapter) is derived from `model.adapter`, so register
`model` with its adapter before calling `createUsers()`. With
`createObjectionAdapter()`, call `createUsers()` at most once per model.
Returns [`Users`](#users).

| Parameter | Type                                        | Description                                                                                                                                                                            |
| --------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`   | class                                       | The model of the users, registered with its adapter (`model.adapter`): with `createObjectionAdapter()`, a model with [`UserMixin`](./model.md#usermixin). Its instances are the users. |
| `options` | [`CreateUsersOptions`](#createusersoptions) | Required.                                                                                                                                                                              |

Throws if `model.adapter` is missing (the model is not registered with an
adapter), if called twice for the same model with `createObjectionAdapter()`, if
`properties.username` is not declared on the model, if `secrets` is empty or
holds an empty or missing one, if `session.expiresAfter` isn't a valid duration,
if a default `Session` or `Credential` model is missing, and with a
`credentials.model` that can't store them: with `createObjectionAdapter()`, one
without [`CredentialMixin`](./model.md#credentialmixin).

### CreateUsersOptions

| Option                            | Type                               | Description                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find`                            | shape                              | Which users log in and have sessions, and what is loaded of them, as the adapter says it: with `createObjectionAdapter()`, a [shape](./controllers.md#shapes) or the name of one, without the function form. Its `properties` also load the id, the username, the password hash and `lastLogin`.                                                                                 |
| `secrets`                         | `string[]`                         | The secrets that sign the session cookie, the cookies of [`setSignedCookie()`](#users) and the links of password resets. The first one signs, and all of them verify, so secrets can rotate. Required.                                                                                                                                                                           |
| `session.model`                   | class                              | The model that stores the sessions, as the adapter knows it: with `createObjectionAdapter()`, a model with [`SessionMixin`](./model.md#sessionmixin). By default, the model named `Session`.                                                                                                                                                                                     |
| `session.expiresAfter`            | `number \| string`                 | The lifetime of sessions, in milliseconds or as a duration such as `'24h'`. Required.                                                                                                                                                                                                                                                                                            |
| `session.cookieName`              | `string`                           | The name of the session cookie. By default, the lowercased name of the user model and `.sess`, such as `admin.sess`.                                                                                                                                                                                                                                                             |
| `session.secure`                  | `boolean`                          | Whether browsers only send the session cookie and those of [`setSignedCookie()`](#users) over HTTPS. By default, if the request is one.                                                                                                                                                                                                                                          |
| `credentials`                     | `boolean \| { model? }`            | Enables the credentials of the users beyond their password, which passkeys and TOTP need. `true` uses the model named `Credential`; `{ model }` names another, as the adapter knows it (with `createObjectionAdapter()`, a model with [`CredentialMixin`](./model.md#credentialmixin)). Without it, users log in with their password only.                                       |
| `properties`                      | `{ username?, hash?, lastLogin? }` | The JS property names on the user model that hold the username, password hash, and last-login timestamp, defaulting to `'username'`, `'hash'`, and `'lastLogin'`. With `createObjectionAdapter()`, the model declares `properties.username`; `properties.hash` and `properties.lastLogin` only take their defaults and throw otherwise (map database column names through Knex). |
| `minPasswordLength`               | `number`                           | Minimum length for new passwords, checked on model writes, `setPassword()` of the built-in adapters, and password change/reset actions, never at login. Defaults to `8` in Objection and Drizzle; a custom `UserSource` validates its own passwords.                                                                                                                             |
| `limitLogins`                     | `boolean`                          | Whether wrong passwords make their client wait, `true` by default, see [Limits on passwords](../../guide/server/users.md#limits-on-passwords).                                                                                                                                                                                                                                   |
| `name`                            | `string`                           | The name that browsers and authenticator apps show, such as the app's name. Passkeys and TOTP throw without it.                                                                                                                                                                                                                                                                  |
| `passkeys`                        | `boolean \| object`                | Routes the [passkey actions](#passkey-actions). `true` uses the defaults of the options below. Throws without `credentials`.                                                                                                                                                                                                                                                     |
| `totp`                            | `object`                           | Routes the [TOTP actions](#totp-actions). Throws without `credentials`.                                                                                                                                                                                                                                                                                                          |
| `passwordReset`                   | `object`                           | Routes the [password reset actions](#password-reset-actions).                                                                                                                                                                                                                                                                                                                    |
| `confirmedAccess.expiresAfter`    | `number \| string`                 | How long logins and `'post confirm-access'` confirm the access, in milliseconds or as a duration, `'10m'` by default, see [Confirmed access](../../guide/server/users.md#confirmed-access).                                                                                                                                                                                      |
| `confirmedAccess.propertyChanges` | `string[]`                         | Further properties of existing users whose changes need confirmed access in model controllers, as those of the password, the username and `roles` do.                                                                                                                                                                                                                            |
| `afterLogin`                      | `(context) => unknown`             | Called after each login through the actions, also with a passkey or a code, with the context of the request and the logged-in user as its `user`. May be asynchronous. If it throws, the login fails and the session ends.                                                                                                                                                       |

`passkeys`:

| Option    | Type       | Default                   | Description                                                                           |
| --------- | ---------- | ------------------------- | ------------------------------------------------------------------------------------- |
| `domain`  | `string`   | The host of the request   | The domain that the passkeys belong to, the relying party id of WebAuthn.             |
| `origins` | `string[]` | The origin of the request | The origins of the pages that may use the passkeys, e.g. of an admin on another host. |

`totp`:

| Option   | Type     | Description                                                                                                                                                     |
| -------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secret` | `string` | A long random string of the app, from which the keys are derived that encrypt the users' TOTP secrets and hash their backup codes. Required: throws without it. |

`passwordReset`:

| Option         | Type                   | Default              | Description                                                                                                                                                                                                        |
| -------------- | ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `confirmUrl`   | `string`               |                      | The URL of the page that the emails link to, with a `{token}` placeholder for the token, best in the fragment. Required: throws without the placeholder.                                                           |
| `send`         | `(context) => unknown` |                      | Sends `user` of the context the email with its `url`, the `confirmUrl` with the token. Required. May be asynchronous. It runs without the response waiting for it, so the context only serves to read the request. |
| `onError`      | `(context) => void`    | `onError` of the API | Receives the errors of `send()`, which don't change the response.                                                                                                                                                  |
| `expiresAfter` | `number \| string`     | `'1h'`               | How long the links are valid, in milliseconds or as a duration.                                                                                                                                                    |
| `resendAfter`  | `number \| string`     | `'1m'`               | The time before a user gets another link. Requests in between respond the same way, but send nothing. The times are kept in memory, per process.                                                                   |

### Users

The result of `createUsers()`. `Users<U>` takes the type of the users.

| Member                                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `findById(id)`                           | Resolves to the user with the id, a string, or to `null`, also for ids that can't be of a user.                                                                                                                                                                                                                                                                                                                                  |
| `findByUsername(username)`               | Resolves to the user with the username, or to `null`.                                                                                                                                                                                                                                                                                                                                                                            |
| `verifyLogin(username, password)`        | Resolves to the user with the username and password, or to `null`, without logging in. Compares the passwords of unknown users against a dummy hash, so that the response time doesn't tell which usernames exist. Counts wrong passwords, and throws an [`HttpError`](./controllers.md#httperror) with status 429 or 503 if the client has to wait, see [Limits on passwords](../../guide/server/users.md#limits-on-passwords). |
| `login(user)`                            | Sets the `lastLogin` of a stored user and logs them in to the session of the request, with a new session id. Throws unless the request runs the `middleware` of these users. Doesn't ask for TOTP codes and doesn't confirm the access.                                                                                                                                                                                          |
| `setPassword(user, password)`            | Stores the new password. In a request of these users, the session of the request stays logged in if it is the user's own. The user's other sessions end.                                                                                                                                                                                                                                                                         |
| `defineActions()`                        | Returns the mixin with the [actions](#actions) of the users, for [`defineController()`](./controllers.md), with the features of the [options](#createusersoptions). In a model controller of the users' model, it resolves `self` to the id of the logged-in user in the record actions, and responds with 401 for it without a login.                                                                                           |
| `isSelf`                                 | A function for `authorize` of record actions: `true` for the logged-in user's own record in model controllers of these users, `false` otherwise, also in controllers of other models. It doesn't limit the fields, see [Actions](../../guide/server/users.md#actions).                                                                                                                                                           |
| `middleware`                             | The Hono middleware that loads the session before, and saves it after the request, also when it fails. `createApi()` and `createAdmin()` run it when they receive the users. As the middleware of an action, it sets `c.var.session` to the session of these users up to the end of the action.                                                                                                                                  |
| `getUser(c)`                             | Resolves to the user of the session of Hono's context `c`, or to `null`. Throws without the `middleware`.                                                                                                                                                                                                                                                                                                                        |
| `readSignedCookie(name)`                 | Resolves to the value of a cookie of the running request that one of `secrets` signed, or to `null`.                                                                                                                                                                                                                                                                                                                             |
| `setSignedCookie(name, value, options?)` | Resolves once it has set a cookie on the response of the running request, signed with the first secret, with `httpOnly`, `sameSite: 'Lax'`, `secure` for requests over HTTPS, and `expires` after the lifetime of sessions. `options` are those of Hono's [cookie helper](https://hono.dev/docs/helpers/cookie) and override these defaults.                                                                                     |
| `deleteSignedCookie(name, options?)`     | Deletes a cookie. Cookies with their own `path` or `domain` need these in `options` too.                                                                                                                                                                                                                                                                                                                                         |

`users` is the `users` option of [`createApi()`](./controllers.md), which
needs its `middleware` and `getUser()`. The three cookie functions and
`useSession()` work during the requests of an API, which keeps Hono's context
for them.

## Actions

`users.defineActions()` returns a mixin with the actions below, keyed by method
and path under the path of their controller, e.g. `POST users/login`. Each
action sets `authorize: true` and `transacted: false` itself, whatever its
controller sets, and each handler checks what it needs:

- _Login_: answers 401 with `'Unauthorized Access'` without a logged-in user
  of these users.
- _Confirmed_: needs a login as above, and answers 403 with
  `{ message: 'Confirmation required', confirmationRequired: true }` without
  [confirmed access](../../guide/server/users.md#confirmed-access).

Bodies are JSON. Actions without a response body answer 204. Errors answer
with their status and a JSON body with `status` and `message`, the messages
below.

| Action                  | Needs     | Body                                                | Response                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | --------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'post login'`          |           | `{ username, password }`                            | Logs in, sets `lastLogin`, confirms the access and gives the session a new id: `{ user }`. For users with TOTP, `{ codeRequired: true }` with status 200 and a pending login, see [TOTP actions](#totp-actions). 400 with `'Missing credentials'`, 401 with `'Password or username is incorrect'`. 429 and 503 if the client has to wait, see [Limits on passwords](../../guide/server/users.md#limits-on-passwords).                 |
| `'post logout'`         |           |                                                     | Clears and deletes a session with a login or a pending login, and its cookie. Anonymous sessions stay as they are.                                                                                                                                                                                                                                                                                                                    |
| `'get self'`            |           |                                                     | The logged-in user as JSON, without the hash, or 204 without a login.                                                                                                                                                                                                                                                                                                                                                                 |
| `'get capabilities'`    |           |                                                     | `{ hasPasskeys, hasTotp, hasPasswordChange, hasPasswordReset }`: the features that the actions have, which the admin offers. `hasPasswordChange` is always `true`.                                                                                                                                                                                                                                                                    |
| `'post confirm-access'` | Login     | `{ password }`, `{ password, code }`, `{ passkey }` | Confirms the access with the password, plus `code` for users with TOTP, or with `passkey`, the response of `startAuthentication()` for the options of `'post passkey-login-options'`. `{ codeRequired: true }` with status 200 when the code is missing. 401 with `'Password is incorrect'`, `'Code is incorrect'` or `'Passkey is incorrect'`, also for the passkeys of other users. 429 and 503 for passwords as in `'post login'`. |
| `'post password'`       | Confirmed | `{ password }`                                      | Changes the password of the logged-in user, validated by the user model. The session of the request stays logged in, and the user's other sessions end. 400 with the validation errors of a missing or invalid password.                                                                                                                                                                                                              |

### Passkey actions

Routed with the `passkeys` option:

| Action                         | Needs     | Body                                    | Response                                                                                                                                                                                |
| ------------------------------ | --------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'post passkey-login-options'` |           |                                         | The options of a passkey login for `startAuthentication()` of `@simplewebauthn/browser`, without a username.                                                                            |
| `'post passkey-login'`         |           | The response of `startAuthentication()` | Logs in like `'post login'`, without asking for a TOTP code: `{ user }`. 401 with `'Passkey is incorrect'` for unknown passkeys and failed verifications.                               |
| `'get passkeys'`               | Login     |                                         | The passkeys of the user: `[{ id, name, createdAt, lastUsedAt }]`.                                                                                                                      |
| `'post passkey-options'`       | Confirmed |                                         | The options of a new passkey for `startRegistration()`, which exclude the user's passkeys.                                                                                              |
| `'post passkeys'`              | Confirmed | The response of `startRegistration()`   | Stores the passkey, named after its provider, e.g. `'1Password'`, or `'Passkey'` for unknown ones: `{ id, name, createdAt, lastUsedAt }`. 400 with the reason of a failed verification. |
| `'delete passkeys/:id'`        | Confirmed |                                         | Deletes a passkey of the user. 404 for other ids.                                                                                                                                       |

The challenges of the options are kept in the session, those of logins and of
new passkeys apart, and each can be answered once within 5 minutes, also by a
failing answer. Without one, the answer is 400 with
`'Missing or expired passkey challenge'`. Passkeys are discoverable and verify
the user. Each use stores the passkey's new signature counter and
`lastUsedAt`.

### TOTP actions

Routed with the `totp` option:

| Action                | Needs     | Body       | Response                                                                                                                                                                                                                |
| --------------------- | --------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'post login-code'`   |           | `{ code }` | Completes the pending login of `'post login'` with a TOTP code or a backup code, like `'post login'`: `{ user }`. 400 with `'Missing or expired login'`, 401 with `'Code is incorrect'`.                                |
| `'get totp'`          | Login     |            | `{ enabled, backupCodes }`, with the number of the remaining backup codes.                                                                                                                                              |
| `'post totp'`         | Confirmed |            | A new secret, kept in the session until it is confirmed: `{ uri, secret }`, the `otpauth://` URI for the QR code of authenticator apps, and the secret in base32 to enter by hand. 409 with `'TOTP is already set up'`. |
| `'post totp-confirm'` | Confirmed | `{ code }` | Stores the secret with a code of it, and creates 10 backup codes: `{ backupCodes }`, only shown in this response. 400 with `'Missing or expired TOTP confirmation'`, 401 with `'Code is incorrect'`, 409 as above.      |
| `'delete totp'`       | Confirmed |            | Turns TOTP off and deletes the backup codes.                                                                                                                                                                            |

Pending logins and new secrets last 5 minutes. A pending login is kept in the
session, which gets a new id.
Ten wrong codes in a row lock the codes of the user for 15 minutes, across
pending logins and sessions: the tenth and all codes during the lock answer 429
with `'Too many attempts'` and a `Retry-After` header of the seconds until the
lock ends, also in `'post confirm-access'`. Wrong codes in
`'post totp-confirm'` don't count, as the user already has the secret. Each
TOTP code is accepted once, also the one that confirmed the setup and in
parallel requests, as well as the codes before and after the current one for
clocks that drift. Each backup code is removed once used.

Without the `totp` option, users who have TOTP set up can't log in with their
password: `'post login'` and `'post confirm-access'` answer like for a wrong
password, and report the misconfiguration to `onError`.

The credentials of TOTP are stored under the name of the user model, which
also encrypts their secrets, so they don't move to other users or models.

### Password reset actions

Routed with the `passwordReset` option:

| Action                          | Body                  | Response                                                                                                                                                                |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'post password-reset'`         | `{ username }`        | Sends a link to the user of the username through `send()`, at most once per `resendAfter` and user. Answers 204 also for unknown usernames, and 400 without a username. |
| `'post password-reset-confirm'` | `{ token, password }` | Sets the password of the link's user, validated by the user model. Doesn't log in. 400 with `'Invalid or expired token'`, or with the validation errors.                |

The token holds the id of the user and its creation time, with a signature of
these and of the user's `hash`, `lastLogin` and username, so a login, a
password change or a username change ends the link, see
[Password reset](../../guide/server/users.md#password-reset).

## useSession()

```js
const session = useSession()
```

Returns the [`Session`](#session) of the running request. Throws outside of
the requests of an API, and when the request has no session, as without
`users` in `createApi()`. Middleware also reads it from `c.var.session`.

### Session

| Member                                 | Description                                                                                                                                                                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`                                | The stored value, an object that is saved as JSON when it changed. The app adds its own keys and changes them in place. The package keeps `passport`, `confirmedAccess`, `pendingLogin`, `pendingTotp`, `authenticationChallenge` and `registrationChallenge` in it. |
| `login(user)`                          | Logs the user in for this and the next requests, and gives the session a new id. Doesn't set `lastLogin`: [`users.login()`](#users) does.                                                                                                                            |
| `logout()`                             | Clears the whole value, and deletes the session and its cookie.                                                                                                                                                                                                      |
| `getUser()`                            | Resolves to the logged-in user, loaded once per request, or to `null`, also for users that no longer exist or that changed their password since the login.                                                                                                           |
| `refreshFingerprint(sourceName, user)` | Keeps the session after its user changed the password, while the user's other sessions end. Does nothing for other users, also those of other sources.                                                                                                               |
| `checkConfirmedAccess()`               | Resolves to the logged-in user. Throws an `HttpError` with status 401 without a login, and with 403 and `confirmationRequired` without confirmed access.                                                                                                             |

### AuthUser

What the package reads of users, beside the `id` and `roles` of the `User` of
`@ditojs/server`. The JSON of users goes out to clients, so it leaves out the
hash.

| Property    | Type                     | Description                                                                                        |
| ----------- | ------------------------ | -------------------------------------------------------------------------------------------------- |
| `id`        | `number \| string`       |                                                                                                    |
| `roles`     | `string[] \| null`       | Optional. The roles that [`authorize`](../../guide/server/controllers.md#authorization) checks.    |
| `hash`      | `string \| null`         | Optional. The hash of the password, or `null` for users without one. Sessions end when it changes. |
| `lastLogin` | `Date \| string \| null` | Optional. A login changes it, which ends password reset links.                                     |

## UsersAdapter

The part of an ORM's adapter that stores users, sessions and credentials.
`createObjectionAdapter()` of `@ditojs/objection` implements it with the
models of the adapter: the user model with
[`UserMixin`](./model.md#usermixin), the sessions in `session.model` with
[`SessionMixin`](./model.md#sessionmixin), and the credentials in the model
with [`CredentialMixin`](./model.md#credentialmixin).

```ts
interface UsersAdapter<Find = any> {
  createSessionStore(model?: any): SessionStore
  createUserSource(
    model: any,
    find?: Find,
    options?: {
      properties?: {
        username?: string
        hash?: string
        lastLogin?: string
      }
      minPasswordLength?: number
      confirmedAccess?: { propertyChanges?: string[] }
    }
  ): UserSource<any>
  createCredentials(model: any, credentialModel?: any): Credentials
}
```

### UserSource

The users of one kind.

```ts
interface UserSource<U extends AuthUser = AuthUser> {
  name: string
  findById(id: string): Promise<U | null>
  findByUsername(username: string): Promise<U | null>
  getUsername(user: U): string
  getHash?(user: U): string | null | undefined
  getLastLogin?(user: U): Date | string | null | undefined
  verifyPassword(user: U, password: unknown): Promise<boolean>
  setPassword(user: U, password: string): Promise<void>
  setLastLogin(user: U, lastLogin: Date): Promise<void>
  setHash?(user: U, hash: string): Promise<boolean>
}
```

| Member             | Description                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`             | The users' prefix in sessions and credentials, as in `'<name>-<id>'`, e.g. the name of the model. It has no hyphen.                                                                                                                                   |
| `findById()`       | Resolves to `null` for ids that can't be of a user, as of tampered tokens.                                                                                                                                                                            |
| `getUsername()`    | Reads the username property (`properties.username`) from `user`.                                                                                                                                                                                      |
| `getHash()`        | Optional. Reads the password hash property (`properties.hash`) from `user`, falling back to `user.hash`.                                                                                                                                              |
| `getLastLogin()`   | Optional. Reads the last-login property (`properties.lastLogin`) from `user`, falling back to `user.lastLogin`.                                                                                                                                       |
| `verifyPassword()` | Compares passwords also for users without one, so that the response time doesn't tell them apart.                                                                                                                                                     |
| `setPassword()`    | Stores the hash of the password at once, and sets it on `user`.                                                                                                                                                                                       |
| `setLastLogin()`   | Stores the value at once, and sets it on `user`.                                                                                                                                                                                                      |
| `setHash()`        | Optional. Replaces the hash by a newer one of the same password after a login, and sets it on `user`, unless the stored hash changed since the user was loaded. Resolves to whether it did so. `verifyPassword()` then has to verify Argon2id hashes. |

### SessionStore

The stored sessions of all kinds of users. Implement it outside of the
transaction of the request, as sessions load before and save after the
actions, also after failed ones.

```ts
interface SessionStore {
  find(id: string): Promise<SessionValue | null>
  insert(id: string, value: SessionValue, expiresAt: Date): Promise<void>
  update(id: string, value: SessionValue, expiresAt: Date): Promise<boolean>
  delete(id: string): Promise<void>
}
```

`find()` resolves to `null` for sessions that don't exist or that expired.
`update()` resolves to whether the session still exists. The value is the
object of [`session.value`](#session).

### Credentials

The stored credentials of the users of one kind, by their `type`, `'passkey'`
or `'totp'`. Implement it outside of the transaction of the request, so that
failed TOTP codes stay counted when the request fails.

```ts
interface Credentials {
  list(user: AuthUser, type: string): Promise<Credential[]>
  findFirst(user: AuthUser, type: string): Promise<Credential | null>
  findByKey(type: string, key: string): Promise<Credential | null>
  insert(
    user: AuthUser,
    type: string,
    values: { data: any; key?: string | null; name?: string | null }
  ): Promise<Credential>
  update(
    id: number | string,
    values: { data: any; lastUsedAt?: Date }
  ): Promise<void>
  lockFirst<T>(
    user: AuthUser,
    type: string,
    callback: (
      credential: Credential | null,
      update: (values: { data: any; lastUsedAt?: Date }) => Promise<void>
    ) => Promise<T>
  ): Promise<T>
  delete(user: AuthUser, type: string, id?: string): Promise<number>
}
```

| Member        | Description                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `insert()`    | Rejects when the `key` is taken by a credential of these users, as keys are unique per kind of users.                                                            |
| `lockFirst()` | Locks the user's first credential of `type` until `callback` ends, so that parallel requests don't accept the same code. Resolves to the result of the callback. |
| `delete()`    | Deletes the user's credentials of `type`, or only the one with `id`, and resolves to their number.                                                               |

### Credential

A passkey or the TOTP secret of a user.

| Property     | Type               | Description                                                                                                                                                |
| ------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | `number \| string` |                                                                                                                                                            |
| `userId`     | `string`           | The id of the user, also of numeric ids.                                                                                                                   |
| `key`        | `string \| null`   | The credential id of passkeys, unique per kind of users.                                                                                                   |
| `name`       | `string \| null`   | The name of the provider of passkeys.                                                                                                                      |
| `data`       | `any`              | The public key, signature counter and transports of passkeys. The encrypted secret, last accepted time step, backup code hashes and failure count of TOTP. |
| `createdAt`  | `Date \| null`     |                                                                                                                                                            |
| `lastUsedAt` | `Date \| null`     | The time of the last use of a passkey or a TOTP code.                                                                                                      |
