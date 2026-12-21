# Upgrading to 9.x

## Unified `dito` CLI

The `dito` CLI binary moved from `@ditojs/objection` (and `@ditojs/drizzle`)
to `@ditojs/app` so applications running one or more adapters share a single
command without binary collisions.

Every command now takes the path to the module exporting the `Application`
instance (instead of `./src/server/adapter.js` or `./config/index.js`).

> **Important for 8.x apps:** Make sure importing that module registers your
> adapter(s) on `app` (for example, by creating the adapter inside `app.js`, or
> by exporting `app` from a CLI entry module that imports your adapter module).
> If `adapter.js` previously imported `app.js` while `app.js` did not import or
> create the adapter, passing `./src/server/app.js` alone will run with no
> registered adapters.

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

When an application registers multiple adapters (for example Objection and
Drizzle during an incremental migration), pass `--adapter=<name>` to scope any
command or `dito console` session to one adapter. In a multi-adapter `console`
session, all adapters are available on the `adapters` global.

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

## Users and credential models

`createUsers()` now accepts `usernameColumn`, `hashColumn`, and
`lastLoginColumn` for user models whose columns do not use the default names
`username`, `hash`, and `lastLogin`. With `@ditojs/objection`, `usernameColumn`
replaces `UserMixin`'s `usernameProperty` for those users.

`createUsers()` also defaults `session.model` to `Session` and
`credentials: true` to `Credential`, and accepts `credentials: { model }` to
name a custom credential model. Similarly, `createObjectionAdapter()` accepts
`assets: { model }` to name a custom asset model (defaulting to `Asset` or
`AssetModel`).
