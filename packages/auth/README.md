# Dito.js Auth

Dito.js is a declarative web framework with a focus on API driven development,
built on web standards and Vue.js.

Released in 2018 under the MIT license, with support by https://lineto.com/

`@ditojs/auth` adds sessions and users to Dito.js apps.

- [`createUsers()`](https://github.com/ditojs/dito/blob/main/docs/api/server/auth.md#createusers)
  sets up one kind of users on a model (deriving the adapter from the model),
  with stored sessions and their ids in signed cookies.
- Its actions have login, logout, confirmed access, password change and reset,
  passkeys and TOTP.
- The ORM adapter implements `UsersAdapter` (such as `createObjectionAdapter()`
  and `createDrizzleAdapter()`) to store users, sessions and credentials.

```js
import { Application } from '@ditojs/app'
import { createApi, createHono, defineController } from '@ditojs/server'
import { createObjectionAdapter } from '@ditojs/objection'
import { createUsers } from '@ditojs/auth'

const adapter = createObjectionAdapter({ knex, models: { Admin, Session } })
const app = new Application({ config, adapters: { main: adapter } })

const admins = createUsers(Admin, {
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
  createApi({ controllers: { users, ...controllers }, users: admins })
)
```
