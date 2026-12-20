# Upgrading to 9.x

## Unified `dito` CLI

The `dito` CLI binary moved from `@ditojs/objection` (and `@ditojs/drizzle`)
to `@ditojs/app` so applications running one or more adapters share a single
command without binary collisions.

Every command now takes the path to the module exporting the `Application`
instance (instead of `./src/server/adapter.js` or `./config/index.js`). Update
your `package.json` scripts:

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
