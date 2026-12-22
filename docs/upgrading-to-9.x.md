# Upgrading to 9.x

This guide describes how to upgrade an app from Dito.js 8.1.0 to 9.x.
[`CHANGELOG.md`](../CHANGELOG.md) lists all changes.

## Drizzle

Drizzle is the future of Dito.js: `@ditojs/drizzle` runs models, controllers,
uploads and users on [Drizzle ORM](https://orm.drizzle.team). It's in active
development. Upgrading to 9.x doesn't need it, as `@ditojs/objection` keeps
working. Its [README](../packages/drizzle/README.md) describes how to use it
and [how it differs from `@ditojs/objection`](../packages/drizzle/README.md#differences-from-ditojsobjection).

## Application adapters

Adapters are now registered explicitly on `Application` instead of receiving
`app` as their first argument and auto-registering as a side effect:

- **`new Application({ adapters })`:** Pass adapters in the `adapters` option
  keyed by your chosen names (for example `{ main }` or `{ main, legacy }`).
  Registered adapters are available on `app.adapters`. For typed access in
  TypeScript, augment `ApplicationAdapters` in `@ditojs/app` (like
  `ApplicationServices` and `ApplicationStorages`):

  ```ts
  import type { ObjectionAdapter } from '@ditojs/objection'

  declare module '@ditojs/app' {
    interface ApplicationAdapters {
      main: ObjectionAdapter
    }
  }
  ```

- **`createObjectionAdapter(options)`:** Remove the leading `app` argument and
  pass the adapter to `new Application({ adapters: { ... } })`.
- **`createApi({ controllers, users })`:** Derives its adapter from its model
  controllers or `users`, see
  [`createApi()`](api/server/controllers.md#createapi). The `Adapter` interface
  exported by `@ditojs/server` is renamed to `ApiAdapter`.
- **`createUsers(User, options)`:** Derives its adapter from `model.adapter`
  and no longer takes an `adapter` option, see
  [`createUsers()`](api/server/auth.md#createusers).

`adapter.app`, `Model.app`, and `model.$app` throw until the adapter is passed
to `new Application({ adapters })`, and `createUsers()` needs the user model
registered with an adapter, so create the adapter first.

```js
// Before (8.1):
const app = new Application({ config, services })
export const adapter = createObjectionAdapter(app, { knex: config.knex, models })
const users = createUsers(User, {
  adapter,
  secrets,
  session: { model: Session, expiresAfter: '24h' }
})
hono.route('/api', createApi({ controllers, adapter, users }))

// After (9.x):
export const adapter = createObjectionAdapter({ knex: config.knex, models })
const app = new Application({ config, services, adapters: { main: adapter } })
const users = createUsers(User, { secrets, session: { expiresAfter: '24h' } })
hono.route('/api', createApi({ controllers, users }))
```

## Unified `dito` CLI

The `dito` CLI binary moved from `@ditojs/objection` to `@ditojs/app`. Make
sure `@ditojs/app` is a direct dependency of your project, as it is now the
only package providing the `dito` binary.

Every command now takes the path to the module whose default export is the
`Application` instance (instead of `./src/server/adapter.js` or
`./config/index.js`). Keep the application in its own module, separate from the
server entry point (see
[A first application](guide/server/index.md#a-first-application)), so CLI
commands can import it without starting the server:

```js
// src/server/app.js
import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '@ditojs/objection'
import config from '../../config/index.js'
import * as models from './models/index.js'

export const adapter = createObjectionAdapter({ knex: config.knex, models })
const app = new Application({ config, adapters: { main: adapter } })

export default app
```

Update your `package.json` scripts:

```json
{
  "scripts": {
    "console": "dito console ./src/server/app.js",
    "db:migrate": "dito db:migrate ./src/server/app.js",
    "db:rollback": "dito db:rollback ./src/server/app.js",
    "db:reset": "dito db:reset ./src/server/app.js",
    "db:unlock": "dito db:unlock ./src/server/app.js",
    "db:seed": "dito db:seed ./src/server/app.js",
    "db:create_migration": "dito db:create_migration ./src/server/app.js",
    "db:list_asset_config": "dito db:list_asset_config ./src/server/app.js",
    "db:recount_assets": "dito db:recount_assets ./src/server/app.js",
    "db:find_orphaned_files": "dito db:find_orphaned_files ./src/server/app.js",
    "db:delete_expired_records": "dito db:delete_expired_records ./src/server/app.js"
  }
}
```

When an application configures multiple adapters (for example
`adapters: { main, legacy }`), pass `--adapter=<name>` (matching a key in
`app.adapters`) to scope any command or `dito console` session to one adapter.
In a multi-adapter `console` session, all adapters are available on
`adapters.<name>`.

## Typed model controller variables

The variables added by model controllers (`model`, `createQuery()`,
`fetchRecords()`, `id`, `fetchRecord()`, and `parentId`) are no longer on the
global `DitoVariables` interface; they are now typed only inside model
controllers and their relation sub-controllers via `ModelVariables` and
`RelationVariables` (exported by `@ditojs/objection`):

- Type reusable mixins that read model controller variables with
  `defineMixin<ModelVariables>({ ... })` (or `MixinDefinition<ModelVariables>`),
  and relation mixins with `RelationVariables`.
- Plain controllers (`defineController()`) no longer accept mixins typed with
  `ModelVariables`.
- `Middleware<Variables = {}>` is now a custom function type whose context
  exposes `c.get()` and `c.set()` for controller-scoped variables rather than a
  plain alias for Hono's `MiddlewareHandler`. Existing Hono middleware still
  passes without changes.

## Users, credential, and asset models

- **Credential model lookup:** `createUsers()` defaults `session.model` to
  `Session`; `credentials: true` requires a model named `Credential`, otherwise
  pass `credentials: { model }`. Without a `credentials` option, Objection now
  looks up only a model named `Credential` (8.1 auto-discovered any single
  `CredentialMixin` model), so apps whose credential model has another name
  must pass `credentials: { model }` or deleting a user leaves its credentials
  behind. The unused `UserMixin.credentialClass` static property is removed.
- **Asset model startup check:** `createObjectionAdapter()` accepts
  `assets: { model }` to name a custom asset model (defaulting to `Asset`).
  Passing an `assets` option without an `Asset` model or `assets.model` now
  throws at startup (8.1 skipped asset handling silently).

## Upgrading from 9.1 to 9.2

- Rename the key `query` of Objection [shapes](api/server/controllers.md#shapes)
  to `modify`: in `find`, in `static shapes` and in `find()` of queries. There
  is no alias, and shapes with `query` throw. The `query` of actions, which
  declares their parameters, stays as it is.
- Replace `usernameColumn`, `hashColumn`, and `lastLoginColumn` in
  [`createUsers()`](api/server/auth.md#createusersoptions) with
  `properties: { username, hash, lastLogin }`. With Objection, only `username`
  can differ from its default, and `createUsers()` is called once per model.
- Declare the username property in `static properties` (and `declare` its
  TypeScript property, as [`UserMixin`](api/server/model.md#usermixin) no
  longer adds or types `username`), and remove
  `static options.usernameProperty` and `passwordProperty`.
- Import the type `ApiAdapter` instead of `Adapter` from `@ditojs/server`.

```js
// Before (9.1):
export class Customer extends UserMixin(Model) {
  static options = { usernameProperty: 'email' }
}
const customers = createUsers(Customer, {
  secrets,
  session: { expiresAfter: '24h' },
  usernameColumn: 'email'
})

// After (9.2):
export class Customer extends UserMixin(Model) {
  static properties = {
    email: { type: 'string', required: true }
  }
}
const customers = createUsers(Customer, {
  secrets,
  session: { expiresAfter: '24h' },
  properties: { username: 'email' }
})
```
