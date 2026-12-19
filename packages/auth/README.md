# Dito.js Auth

Dito.js is a declarative web framework with a focus on API driven development,
built on web standards and Vue.js.

Released in 2018 under the MIT license, with support by https://lineto.com/

`@ditojs/auth` adds sessions and users to Dito.js apps.

- `createUsers()` sets up one kind of users on a model, with stored sessions and
  their ids in signed cookies.
- Its actions have login, logout, confirmed access, password change and reset,
  passkeys and TOTP.
- The adapter of the ORM stores the users, sessions and credentials. It
  implements `UsersAdapter`, as `createObjectionAdapter()` of
  `@ditojs/objection` does.

```js
import { createApi, createHono, defineController } from '@ditojs/server'
import { createObjectionAdapter } from '@ditojs/objection'
import { createUsers } from '@ditojs/auth'

const adapter = createObjectionAdapter(app)

const admins = createUsers(Admin, {
  adapter,
  secrets,
  session: { model: Session, expiresAfter: '24h' }
})

const users = defineController({
  path: 'admins',
  mixins: [admins.defineActions()]
})

const hono = createHono()
hono.route(
  '/api/admin',
  createApi({ controllers: { users, ...controllers }, adapter, users: admins })
)
```
