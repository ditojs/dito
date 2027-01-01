# Users and sessions

> The models on this page are those of `@ditojs/objection`. For apps on Drizzle,
> see
> [Users and Authentication](../../../packages/drizzle/README.md#users-and-authentication).

`@ditojs/auth` lets users log in. `createUsers()` sets up one kind of users on
a model, with sessions that are stored in the database and found through a
signed cookie. Its actions log users in and out, change and reset passwords,
and manage passkeys and two-factor authentication.

This page shows how to set them up. The
[Auth API](../../api/server/auth.md) lists every option, action and response.

## Models

Users, sessions and credentials are models of the adapter, with the mixins of
`@ditojs/objection`:

```js
import {
  CredentialMixin,
  Model,
  SessionMixin,
  UserMixin
} from '@ditojs/objection'

export class User extends UserMixin(Model) {
  static properties = {
    username: { type: 'string', required: true },
    roles: { type: 'array', items: { type: 'string' }, default: [] }
  }
}

export class Session extends SessionMixin(Model) {}

export class Credential extends CredentialMixin(Model) {}
```

`UserMixin` adds `password`, which stores a hash of the password in `hash`, and
`lastLogin`. Your model declares its own username property (such as `username`
or `email`), and `createUsers()` configures `properties.username` when it isn't
`'username'`. The `roles` are the model's own
property, which [`authorize`](#the-logged-in-user) reads. `SessionMixin` stores
the sessions, and `CredentialMixin` the passkeys and TOTP secrets of the users.
See [Models: mixins](models.md#mixins) and the
[Mixins API](../../api/server/model.md#mixins).

Add the models to the [adapter](application.md#the-adapter).
[`createUsers()`](#creating-users) uses the models named `Session` and
`Credential` by default (or explicit models via `session.model` and
`credentials: { model }`), and deletes the credentials of its users along with
them, also outside of the API, e.g. in the console. Without passkeys and TOTP,
the credential model can be left out.

Create the tables of the three models with a migration, and run it:

```sh
pnpm db:create_migration create_users User Session Credential
pnpm db:migrate
```

Then create the first user. Set `password`: `UserMixin` stores only its hash.
Either in the console:

```text
dito > User.insert({ username: 'admin', password: 'open sesame', roles: ['admin'] })
```

Or with a seed, which `pnpm db:seed` runs (see [Seeds](database.md#seeds)).
Seeds that are functions don't empty the table, so run this one once:

```js
// seeds/users.js
export default async function ({ User }) {
  return User.insert([
    {
      username: 'admin',
      password: process.env.ADMIN_PASSWORD,
      roles: ['admin']
    }
  ])
}
```

New passwords need at least 8 characters. Pass `minPasswordLength` to
`createUsers()` to set another length, which also counts when users change or
reset their password.

### Password hashes

Passwords are stored as Argon2id hashes, in a column with room for at least 97
characters. Earlier versions stored bcrypt hashes. These keep working, and
each is replaced when its user logs in, which ends the user's other sessions
once. To check passwords in code of your own, use
[`verifyLogin()`](../../api/server/auth.md#users) instead of comparing hashes.

## Creating users

`createUsers()` takes the registered user model and derives its
[adapter](application.md#the-adapter) from it, see
[`createUsers()`](../../api/server/auth.md#createusers):

```js
import { createUsers } from '@ditojs/auth'
import './app.js'
import { Session, User } from './models/index.js'

const users = createUsers(User, {
  secrets: [process.env.SESSION_SECRET],
  session: { model: Session, expiresAfter: '24h' }
})
```

`secrets` sign the session cookie and the links of
[password resets](#password-reset). The first one signs, and all of them
verify, so add a new secret in front and remove the old one later to rotate
them. `session.model` stores the sessions (defaulting to the model named
`Session`), and `session.expiresAfter` is their lifetime, in milliseconds or as
a duration.

`find` says which users log in and have sessions, and what is loaded of them,
as a [shape](./controllers.md#finding-records). Users outside its `where` can't
log in, and their sessions end. With `properties`, handlers and responses only
receive these of the user, along with the id, the username and `lastLogin`:

```js
const users = createUsers(User, {
  secrets: [process.env.SESSION_SECRET],
  session: { model: Session, expiresAfter: '24h' },
  find: {
    properties: { email: true, roles: true },
    where: { active: true }
  }
})
```

The result holds the actions, the session middleware and functions to find and
log in users, see [`Users`](../../api/server/auth.md#users).

## Actions

`users.defineActions()` returns a mixin with the actions of the users. Give it
a controller of its own, and pass `users` to `createApi()`, which then loads
the session and the user of each request:

```js
import { createApi, createHono, defineController } from '@ditojs/server'

const account = defineController({
  path: 'users',
  mixins: [users.defineActions()]
})

const hono = createHono()
hono.route(
  '/api',
  createApi({ controllers: { account, ...controllers }, users })
)
```

See [Controllers](controllers.md) for `defineController()`, mixins and
`createApi()`. The controller above routes:

- `POST /api/users/login` logs in with `{ username, password }` in the body,
  and responds with `{ user }`.
- `POST /api/users/logout` logs out and ends the session. Anonymous sessions
  stay as they are.
- `GET /api/users/self` responds with the logged-in user, or with an empty
  response without a login.
- `GET /api/users/capabilities` tells which of the features below the actions
  have, also before the login.
- `POST /api/users/confirm-access` confirms the access of the logged-in user,
  see [Confirmed access](#confirmed-access).
- `POST /api/users/password` changes the password of the logged-in user to the
  `password` in the body. It needs confirmed access, and the user model
  validates the new password: by default it needs 8 characters, see
  [Models](#models). The user stays logged in
  in the session of the request, and their other sessions end.

The options of `createUsers()` add the actions of
[passkeys](#passkeys), [two-factor authentication](#two-factor-authentication)
and [password resets](#password-reset). `afterLogin` runs after each login
through these actions. If it throws, the login fails:

```js
const users = createUsers(User, {
  // …
  afterLogin({ user }) {
    console.info(`${user.username} logged in`)
  }
})
```

Each of these actions sets `authorize: true` and `transacted: false` itself:
they are open, as they log users in, and each handler checks the login and the
confirmed access that it needs. The settings of their controller don't change
them, so a controller can have more actions with an `authorize` of their own:

```js
import { defineModelController } from '@ditojs/objection'

// Users read and change only themselves, also as `users/self`:
const account = defineModelController({
  model: User,
  path: 'users',
  mixins: [users.defineActions()],
  actions: {
    'get :id': { authorize: users.isSelf },
    'patch :id': {
      authorize: users.isSelf,
      handler({ data, next }) {
        delete data.roles
        return next()
      }
    }
  }
})
```

In a model controller of the users' model, the actions resolve `self` to the
id of the logged-in user in the record actions, and respond with 401 for it
without a login. `users.isSelf` authorizes the logged-in user for their own
record, also in a list with roles, and denies in controllers of other models.
It decides whose record may be changed, not which fields: the handler of
`patch :id` removes those that users may not change themselves, here `roles`,
before the default handler saves the others.

This controller also serves `PATCH /api/users/self`, with which the admin's
[account settings](../admin/views.md#account-settings) save the user.
`GET /api/users/self` stays the action of the users above.

The actions rely on the protection against cross-site request forgery that
`createHono()` adds, see [Controllers](controllers.md).

### Limits on passwords

Wrong passwords make their client wait:

| Wrong passwords                               | Wait                                                         |
| --------------------------------------------- | ------------------------------------------------------------ |
| 5 for the same username from the same address | 1 minute, doubling with each further one, 15 minutes at most |
| 50 from the same address within 15 minutes    | Until the 15 minutes are over, for all usernames             |

Until then, `login`, the password of `confirm-access` and
[`users.verifyLogin()`](../../api/server/auth.md#users) answer 429 with
`'Too many attempts'` and a `Retry-After` header of the seconds to wait, also for
the right password. The admin shows this message, and clients of your own should
too. The count of a username and address ends with the right password, or one
hour after the last wrong one. Unknown usernames count and answer like known
ones.

At most 5 passwords of an address are compared at once. Further ones get the same
answer, with a wait of a second.

The address is that of
[`getClientAddress()`](../../api/server/controllers.md#getclientaddress), so an
app behind proxies needs the right number in the `proxy` option of
[`createHono()`](../../api/server/controllers.md#createhono). Otherwise, all
visitors share the address of a proxy, and the limits with it. Private and local
addresses have no limits, and the addresses of an IPv6 network (/64) count as
one. The counts are kept in memory, per process.

If the proxy has limits of its own, turn these off:

```js
const users = createUsers(User, {
  // …
  limitLogins: false
})
```

There is no limit per username alone, as others could lock users out with it.
Against guesses that come from many addresses, users can protect their logins
with [two-factor authentication](#two-factor-authentication).

With or without these limits, each process compares passwords one after another
and answers other requests in between. While 50 passwords wait, further ones
answer 503 with `Retry-After: 5`.

## The logged-in user

With `users` passed to `createApi()`, the handlers of all its controllers
receive the logged-in user as `user`, or `null` without a login. Middleware
reads it from `c.var.user`. It is the model of the user, loaded for each
request through [`find` of `createUsers()`](#creating-users):

```js
const orders = defineController({
  path: 'orders',
  actions: {
    'get mine': {
      authorize: ({ user }) => !!user,
      handler: ({ user, database }) =>
        Order.query(database).where('customerId', user.id)
    },
    'post :id/refund': {
      authorize: ['admin', 'sales'],
      handler: ({ params, database }) => refundOrder(params.id, database)
    }
  }
})
```

Role names in `authorize` let in the users whose `roles` array has one of
them. Requests without access respond with status 401 without a login, and with
403 with one. A session whose user no longer exists, or whose password changed
since the login, has no user. See
[Controllers: authorization](controllers.md#authorization).

Requests with a `Dito-User` header, as the admin sends it with the id of the
user that its page belongs to, also respond with 401 when another user is logged
in, e.g. in another tab.

The model defines `roles`. For roles that depend on other values, make them a
[computed property](models.md#computed-properties) with a getter, and add
helpers of your own where your code asks for roles:

```js
export class User extends UserMixin(Model) {
  static properties = {
    username: { type: 'string', required: true },
    isOwner: { type: 'boolean', default: false },
    staffRoles: { type: 'array', items: { type: 'string' }, default: [] },
    roles: { type: 'array', items: { type: 'string' }, computed: true }
  }

  // Owners have every role:
  get roles() {
    return this.isOwner ? ['admin', 'editor', 'sales'] : this.staffRoles
  }

  hasRole(...roles) {
    return roles.some(role => this.roles.includes(role))
  }
}
```

The admin's server takes the same `users` to protect its views, see
[the admin guide](../admin/index.md).

## Sessions

A session starts when something is stored in it, and at each login, which
also gives it a new id. Its id is in a cookie named after the user model, e.g.
`user.sess`, signed with the first of `secrets`, with `HttpOnly`,
`SameSite=Lax`, and `Secure` for requests over HTTPS. `session.cookieName`
sets another name.

An app behind a proxy that ends TLS sees its requests as HTTP, and would set
the cookie without `Secure`: tell it with the `proxy` option of
[`createHono()`](../../api/server/controllers.md#createhono), or set
`session.secure` to `true`.

The session is saved when its value changes, also when the action fails, and
each save moves its expiry to `expiresAfter` from then. Sessions are read and
saved outside of the transactions of actions.
[`adapter.deleteExpiredRecords()`](../../api/server/adapter.md#deleteexpiredrecords)
deletes the expired ones.

`useSession()` returns the session of the running request, in the handlers
and the middleware of the API, and in the code that they call:

```js
import { useSession } from '@ditojs/auth'

const cart = defineController({
  path: 'cart',
  authorize: true,
  actions: {
    'post items': ({ data }) => {
      const session = useSession()
      session.value.cartItems = [...(session.value.cartItems ?? []), data.id]
      return session.value.cartItems
    }
  }
})
```

`session.value` is the stored value, an object that the app can add its own
keys to. Change it in place. `session.login(user)` and `session.logout()` log
users in and out, `session.getUser()` resolves to the logged-in user, and
`session.checkConfirmedAccess()` protects security changes, see
[Confirmed access](#confirmed-access).

`users.login(user)` logs in a stored user from the app's own actions, e.g.
after a sign-up, and sets their `lastLogin`. It doesn't ask for the code of
users with two-factor authentication, and doesn't confirm the access.

For cookies of its own, the app uses `users.setSignedCookie()`,
`users.readSignedCookie()` and `users.deleteSignedCookie()` in a request. They
sign with the same `secrets`, and the cookies end with the lifetime of
sessions unless their options say otherwise.

### Several kinds of users

Each call of `createUsers()` is one kind of users, with its own model, cookie
and API, e.g. admins at `/api/admin` and customers at `/api`. They share the
models of the sessions and the credentials, which name users by model and id,
such as `Admin-1`.

An action reaches the session of another kind of users by running their
middleware. Up to the end of the action, `useSession()` and `c.var.session` are
their session, e.g. to let admins log in as a customer. Their middleware stores
the session on a connection of its own, so turn the
[transaction](controllers.md#transactions) of the action off: otherwise each
request needs two connections at once, and blocks if no second one gets free:

```js
import { defineController, HttpError } from '@ditojs/server'

const support = defineController({
  path: 'customers',
  actions: {
    'post :id/impersonate': {
      authorize: 'admin',
      transacted: false,
      middleware: [customers.middleware],
      handler: async ({ params }) => {
        const customer = await customers.findById(params.id)
        if (!customer) throw new HttpError(404)
        await customers.login(customer)
      }
    }
  }
})
```

## Passkeys

Users can also log in with passkeys, without a password. Turn them on in the
options of `createUsers()`, with `credentials: true` (using the model named
`Credential`, or `credentials: { model }` for another) and the `name`
that browsers and passkey managers show:

```js
const users = createUsers(User, {
  // …
  credentials: true,
  name: 'Bookshop',
  passkeys: true
})
```

The passkeys belong to the domain of the requests, and only the pages of the
request's origin can use them. `passkeys: { domain, origins }` sets another
domain, e.g. to share them between subdomains, and the origins of the pages
that may use them, e.g. for an admin on another host than the API. Set
`origins` whenever you set `domain`: without it, the origin is still
taken from each request.

In the browser, `@simplewebauthn/browser` runs the actions against the
authenticator. A logged-in user adds a passkey:

```js
import { startRegistration } from '@simplewebauthn/browser'

const post = async (path, body) => {
  const response = await fetch(`/api/users/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  return response.status === 204 ? undefined : response.json()
}

const optionsJSON = await post('passkey-options')
// Named after its provider, e.g. '1Password':
const passkey = await post(
  'passkeys',
  await startRegistration({ optionsJSON })
)
```

And logs in with it later, without a username:

```js
import { startAuthentication } from '@simplewebauthn/browser'

const optionsJSON = await post('passkey-login-options')
const { user } = await post(
  'passkey-login',
  await startAuthentication({ optionsJSON })
)
```

Passkeys verify the user, e.g. with a fingerprint, so a passkey login doesn't
ask for a code of two-factor authentication.
`passkey-login-options` keeps its challenge in the session, so each request
without a session stores a new one: limit its rate like that of
[logins](#actions). `GET /api/users/passkeys` lists the user's passkeys, and
`DELETE /api/users/passkeys/:id` removes one.

## Two-factor authentication

Users can protect their password logins with a second factor, the codes of an
authenticator app (TOTP). Turn it on with `credentials: true` (or
`credentials: { model }`), the `name` that authenticator apps show, and a
secret, a long random string that encrypts the users' TOTP secrets:

```js
const users = createUsers(User, {
  // …
  credentials: true,
  name: 'Bookshop',
  totp: { secret: process.env.TOTP_SECRET }
})
```

A logged-in user sets up TOTP by scanning the QR code of `uri` in their
authenticator app, e.g. rendered with a QR code library, and confirming it with
a code. The response holds the backup codes, which are only shown once:

```js
const { uri, secret } = await post('totp')
// Show `uri` as QR code, and `secret` to enter by hand:
const { backupCodes } = await post('totp-confirm', { code: '123456' })
```

From then on, their password login answers `codeRequired` instead of logging
in, and the code of the app, or one of the backup codes, completes it within
five minutes:

```js
let response = await post('login', { username, password })
if (response.codeRequired) {
  response = await post('login-code', { code: '123456' })
}
const { user } = response
```

Ten wrong codes in a row lock the codes of the user for 15 minutes, which then
answer 429 with a `Retry-After` header. Failed codes stay counted when the
request fails, as the actions don't run in a transaction.
`GET /api/users/totp` tells whether TOTP is set up and how many backup codes
are left, and `DELETE /api/users/totp` turns it off, with
[confirmed access](#confirmed-access).

Keep the `totp` and `credentials` options for as long as users have TOTP set up.
Without `totp`, their password logins fail like those with a wrong password.
Without `credentials` too, the app doesn't know of their TOTP, and the password
alone logs them in.

## Password reset

Users who forgot their password can set a new one through a link that the app
emails them. Set the URL of the page that the link opens, and send the emails:

```js
const users = createUsers(User, {
  // …
  passwordReset: {
    confirmUrl: 'https://example.com/reset-password#token={token}',
    expiresAfter: '1h',
    async send({ user, url }) {
      await sendEmail({
        to: user.email,
        subject: 'Reset your password',
        text: `Set a new password within the next hour: ${url}`
      })
    }
  }
})
```

The response doesn't wait for `send()`, and is the same whether the user
exists or not. Errors of `send()` go to `onError` of the option, or else to
that of the API.

The token goes in the fragment of the URL, which browsers don't send to
servers, also not in the `Referer` header. The page of the link reads it and
posts it with the new password:

```js
await post('password-reset', { username })
// On the page of the link:
const token = new URLSearchParams(location.hash.slice(1)).get('token')
await post('password-reset-confirm', { token, password })
```

Nothing is stored for the links: the token carries the id of the user and its
creation time, signed with the first of `secrets` together with the user's
`hash`, `lastLogin` and username. Links signed with the other secrets stay
valid. A link works until `expiresAfter`, or until one of these values changes,
so the new hash makes each link work once, and a login ends the links too. The
user logs in with the new password afterwards.

The new password also ends the user's sessions and removes their passkeys, in
case someone else added one. Users add their own again. TOTP stays on.

Each user gets at most one email per `resendAfter`, by default a minute:
further requests in between answer the same, but send nothing. The times of
the last emails are kept in memory, per process. Limit the rate of these
requests per client in the proxy in front of the app.

## Confirmed access

Security changes need confirmed access, so that a session alone, e.g. a stolen
one, can't change how the account logs in: changing the password or the
username, adding and removing passkeys, and turning TOTP on and off. Logging in
confirms the access, also with a passkey or with the TOTP code, for the time of
`confirmedAccess.expiresAfter`:

```js
const users = createUsers(User, {
  // …
  confirmedAccess: { expiresAfter: '10m' } // The default
})
```

Later, these actions answer status 403 with `confirmationRequired`, and the
user confirms the access again with their password, plus the code of their
authenticator app or a backup code if they use TOTP, or with a passkey:

```js
let response = await post('confirm-access', { password })
if (response?.codeRequired) {
  response = await post('confirm-access', { password, code: '123456' })
}
// Or with a passkey, through the options of passkey logins:
const optionsJSON = await post('passkey-login-options')
await post('confirm-access', {
  passkey: await startAuthentication({ optionsJSON })
})
```

The write actions of model controllers need it too, to set the password of an
existing user, also when admins set the passwords of other users, and to change
the username, as password resets go to it, or the `roles`. This also counts for
users that are saved in the graphs of other models. It applies to the users of the
logged-in user's own model, e.g. admins changing admins, and with Objection also
to those of other models with the same table. It doesn't apply to admins changing
customers: `authorize` decides who may change whom. New users only need it if
they get `roles`.

Name further properties that are protected the same way on existing users, e.g.
the `email` that the app sends the password resets to, or those that computed
`roles` depend on. Creating users with them doesn't need it, so check it in the
`post` action too where they give access:

```js
const users = createUsers(User, {
  // …
  confirmedAccess: { propertyChanges: ['email', 'active'] }
})
```

For other changes, call `checkConfirmedAccess()` of the session, which resolves
to the logged-in user:

```js
'post :id/publish': {
  authorize: 'editor',
  handler: async ({ id }) => {
    await useSession().checkConfirmedAccess()
    // …
  }
}
```

Changes through the app's own queries aren't covered. Keep such actions to
admins, or check the confirmed access in them too.

## The admin

The admin logs in through these actions, at the path of its `api.users`,
`'users'` by default as for the controller above, see
[`ApiConfig`](../../api/admin/admin.md#users). It asks
`capabilities` what to offer: its login dialog takes passkeys, TOTP codes and
requests for password resets, and the Security dialog of its account menu
changes the password and manages passkeys and TOTP. Whenever an action answers
`confirmationRequired`, it asks to confirm the access and then repeats the
action.

For the admin's password resets, point `confirmUrl` to the admin, e.g.
`'https://example.com/admin/#password-reset={token}'`.
