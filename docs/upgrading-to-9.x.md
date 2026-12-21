# Upgrading to 9.x

## Dependencies

- **Hono 5:** `@ditojs/server`, `@ditojs/auth`, `@ditojs/objection`, and
  `@ditojs/drizzle` now require peer dependency `hono` `^5.0.3` (up from
  `^4.13.14`). Applications must upgrade to Hono 5 (including apps serving
  `@ditojs/admin/server`, which depends on `@ditojs/server`).
- **Objection.js:** `@ditojs/objection` now requires peer dependency `objection`
  `^4.4.6`.
- **Sass 2:** `@ditojs/build` updated `sass` to `^2.1.0` (up from `^1.108.2`).
  Check your stylesheets against the
  [Dart Sass 2.0 changelog](https://github.com/sass/dart-sass/blob/main/CHANGELOG.md#200).

## Application adapters

Adapters are now registered explicitly on `Application` instead of receiving
`app` as their first argument and auto-registering as a side effect:

- **`new Application({ adapters })`:** Pass adapters in the `adapters` option
  keyed by your chosen names (for example `{ main }` or `{ main, legacy }`).
  Registered adapters are available on `app.adapters`. For typed access in
  TypeScript, augment `ApplicationAdapters` in `@ditojs/app` (like
  `ApplicationServices` and `ApplicationStorages`):

  ```ts
  declare module '@ditojs/app' {
    interface ApplicationAdapters {
      main: ObjectionAdapter
    }
  }
  ```

- **`createObjectionAdapter(options)` and `new ObjectionAdapter(options)`:**
  Remove the leading `app` argument and pass the adapter to
  `new Application({ adapters: { ... } })`.
- **`createDrizzleAdapter({ models, database, ... })`:** Remove the leading
  `app` argument, rename `createDatabase` to `database`, and pass the adapter
  to `new Application({ adapters: { ... } })`.
- **`createApi({ controllers, users })`:** Derives its adapter from its model
  controllers or `users`, see
  [`createApi()`](api/server/controllers.md#createapi).
- **`createUsers(User, options)`:** Derives its adapter from `model.adapter`
  and no longer takes an `adapter` option, see
  [`createUsers()`](api/server/auth.md#createusers).

```js
// Before (8.x):
const app = new Application({ config, services })
export const adapter = createObjectionAdapter(app, { knex: config.knex, models })
const users = createUsers(User, { adapter, secrets, session: { expiresAfter: '24h' } })
hono.route('/api', createApi({ controllers, adapter, users }))

// After (9.x):
export const adapter = createObjectionAdapter({ knex: config.knex, models })
const app = new Application({ config, services, adapters: { main: adapter } })
const users = createUsers(User, { secrets, session: { expiresAfter: '24h' } })
hono.route('/api', createApi({ controllers, users }))
```

## Unified `dito` CLI

The `dito` CLI binary moved from `@ditojs/objection` (and `@ditojs/drizzle`)
to `@ditojs/app` so applications running one or more adapters share a single
command without binary collisions.

Every command now takes the path to the module exporting the `Application`
instance (instead of `./src/server/adapter.js` or `./config/index.js`). Because
adapters are passed to `new Application({ adapters })`, importing `app.js`
automatically makes all configured adapters available to the CLI.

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
`adapters: { main, legacy }` during an incremental migration), pass
`--adapter=<key>` (using a key from `app.adapters`) to scope any command or
`dito console` session to one adapter. In a multi-adapter `console` session,
all adapters are available on `adapters.<key>`.

## Typed model controller variables

The variables added by model controllers (`model`, `createQuery()`,
`fetchRecords()`, `id`, `fetchRecord()`, and `parentId`) are no longer on the
global `DitoVariables` interface; they are now typed only inside model
controllers and their relation sub-controllers via `ModelVariables` and
`RelationVariables` (exported by `@ditojs/objection` and `@ditojs/drizzle`):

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

- **`usernameColumn` vs `UserMixin.options.usernameProperty`:** `createUsers()`
  now accepts `usernameColumn`, `hashColumn`, and `lastLoginColumn` for user
  models whose columns do not use the default names `username`, `hash`, and
  `lastLogin`. With `@ditojs/objection`, `usernameColumn` only configures
  authentication (login, sessions, and confirmed-access username-change checks);
  `UserMixin`'s model schema still reads `static options = { usernameProperty }`.
  For an Objection user model that uses `email` as its username, set
  `static options = { usernameProperty: 'email' }` on the model (which
  `createUsers()` picks up automatically); only pass `usernameColumn` in
  `createUsers()` if auth should use a different property than
  `usernameProperty` (or when using `@ditojs/drizzle`).
- **Credential model lookup:** `createUsers()` defaults `session.model` to
  `Session` and `credentials: true` to `Credential`, and accepts
  `credentials: { model }` to name a custom credential model. Without a
  `credentials` option, Objection now looks up only a model named `Credential`
  (8.0 auto-discovered any single `CredentialMixin` model). Apps whose
  credential model has another name must pass `credentials: { model }` to
  `createUsers()`, or deleting a user leaves its credentials behind.
- **Asset model startup check:** `createObjectionAdapter()` accepts
  `assets: { model }` to name a custom asset model (defaulting to `Asset`).
  Passing an `assets` option without an `Asset` model or `assets.model` now
  throws at startup (8.0 skipped asset handling silently).
