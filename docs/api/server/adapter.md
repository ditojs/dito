# Adapter

```js
import { createObjectionAdapter } from '@ditojs/objection'
```

The adapter runs the [models](model.md) of an [`Application`](application.md):
it creates the Knex instance, keeps the registry of the models and the asset
records, and cleans up expired records. It is also the
[`adapter`](controllers.md#adapter) of [`createApi()`](controllers.md#createapi)
and the [`UsersAdapter`](auth.md#usersadapter) of `createUsers()`, see
[`createObjectionAdapter()`](controllers.md#createobjectionadapter).

## createObjectionAdapter()

```js
const adapter = createObjectionAdapter(app, {
  knex,
  models,
  formats,
  log,
  session,
  authentication,
  assets,
  deleteExpiredRecordsEvery
})
```

Creates the adapter of `app`, sets up its Knex instance and adds its models.
Create it before the application is set up: it listens to the events of `app`,
see [Lifecycle](#lifecycle). Nothing connects to the database until the models
are set up. All options are optional.

```js
// src/server/adapter.js
const adapter = createObjectionAdapter(app, { knex: config.knex, models })
```

See [Application](../../guide/server/application.md) for the whole file.

### Options

| Key                         | Type                                             | Default | Description                                                                                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `knex`                      | `object`                                         |         | The [Knex configuration](https://knexjs.org/guide/#configuration-options), plus `normalizeDbNames` and `typeParsers`. Knex is only set up when `knex.client` is set. `knex.connection` may also be a custom adapter object, e.g. PGlite.              |
| `knex.normalizeDbNames`     | `boolean \| object`                              | `false` | Maps camelCase property names to snake_case columns through Objection's `knexSnakeCaseMappers()`; an object passes options to it.                                                                                                                     |
| `knex.typeParsers`          | `Record<number, (value) => any>`                 |         | PostgreSQL type parsers by type OID, applied when `knex.client` is `'postgresql'`. Parsers for `numeric` (1700) and `int8` (20) also install the matching array parsers.                                                                              |
| `models`                    | `Record<string, Class<Model>> \| Class<Model>[]` |         | Models to add, see [`addModels()`](#addmodels).                                                                                                                                                                                                       |
| `formats`                   | `Record<string, ZodType>`                        | `{}`    | [Zod](https://zod.dev/) schemas that validate the string properties with the format of the same name, see [Model validation](validation.md#formats).                                                                                                  |
| `log`                       | `object`                                         | `{}`    | What the adapter logs, see [`log`](#log). Nothing is logged when the logging of the application is turned off.                                                                                                                                        |
| `session.modelClass`        | `string \| Class<Model>`                         |         | The model that stores the sessions of users, e.g. one using [`SessionMixin`](model.md#sessionmixin), or its name.                                                                                                                                     |
| `authentication`            | `object`                                         |         | See [`authentication`](#authentication).                                                                                                                                                                                                              |
| `assets.deleteUnusedAfter`  | `string \| number \| false`                      | `'24h'` | Minimum age of unused assets without changes before they are deleted, at the next run of [`deleteExpiredRecords()`](#deleteexpiredrecords). `false` keeps them. Strings are parsed by [parse-duration](https://www.npmjs.com/package/parse-duration). |
| `assets.deleteUnsavedAfter` | `string \| number \| false`                      | `'24h'` | Minimum age of uploaded but never saved assets before they are deleted, like `deleteUnusedAfter`. Must not be `0`.                                                                                                                                    |
| `deleteExpiredRecordsEvery` | `string \| number \| false`                      | `'1h'`  | How often [`deleteExpiredRecords()`](#deleteexpiredrecords) runs while the application is started, first one interval after it, at most 24 days (Node's timers can't wait longer). `false` never runs it. See [Lifecycle](#lifecycle).                |

The adapter throws for unknown keys in `assets`, and for durations that aren't
valid, so that mistakes don't delete files that the app means to keep.

### log

```js
createObjectionAdapter(app, {
  log: { sql: true, schema: ['Book'], errors: { sql: true } }
})
```

| Key         | Type                            | Default | Description                                                                                       |
| ----------- | ------------------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `schema`    | `boolean \| string \| string[]` | `false` | Logs the JSON schemas of all models (`true`), or of the named models.                             |
| `relations` | `boolean \| string \| string[]` | `false` | Logs the relation mappings of all models (`true`), or of the named models.                        |
| `sql`       | `boolean`                       | `false` | Logs SQL queries with bindings and durations.                                                     |
| `errors`    | `{ sql?, json? }`               |         | `sql`: keep the SQL query in database errors. `json`: keep the invalid data in validation errors. |

### authentication

```js
createObjectionAdapter(app, {
  session: { modelClass: 'Session' },
  authentication: {
    credentials: { modelClass: 'Credential' }
  }
})
```

| Key                      | Type                     | Description                                                                                                                                      |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `credentials.modelClass` | `string \| Class<Model>` | The model that stores the credentials of all user models, e.g. their passkeys, using [`CredentialMixin`](model.md#credentialmixin), or its name. |

The adapter reads `session` and `authentication` for the users of
`@ditojs/auth`, and throws when `createUsers()` needs a model that they don't
name, see [Users](../../guide/server/users.md).

## Properties

| Name     | Type                           | Description                                                                                                                                                  |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app`    | `Application`                  | The application.                                                                                                                                             |
| `knex`   | `Knex`                         | The Knex instance. Only set when `knex.client` is.                                                                                                           |
| `models` | `Record<string, Class<Model>>` | Model classes by class name.                                                                                                                                 |
| `config` | `object`                       | The options `knex`, `session` and `authentication` as passed, and `formats`, `log` and `assets` with their defaults, which `assets` holds both durations of. |

## Lifecycle

The adapter listens to the events of the application:

| Event           | The adapter                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `'after:setup'` | Sets up the models, see [`setupModels()`](#setupmodels). `app.setup()` emits it after the storages and the services.                                                                             |
| `'after:start'` | Starts the timer of [`deleteExpiredRecords()`](#deleteexpiredrecords), unless `deleteExpiredRecordsEvery` is `false`. The errors of its runs are emitted as `'error'` events of the application. |
| `'before:stop'` | Stops the timer.                                                                                                                                                                                 |

## Models

### addModel()

```js
adapter.addModel(modelClass)
```

Adds a model class, see [`addModels()`](#addmodels).

### addModels()

```js
adapter.addModels({ Book, Author })
```

Adds model classes under their class names, calls each one's
[`configure(adapter)`](model.md#static-configure), after all of them are added,
so that the foreign keys of relations are included regardless of the order of
the models. Logs schemas and relations as set in [`log`](#log). Throws for
values that aren't model classes. Called by `createObjectionAdapter()` with
`models`.

#### Parameters

| Name     | Type                                             | Description                                 |
| -------- | ------------------------------------------------ | ------------------------------------------- |
| `models` | `Record<string, Class<Model>> \| Class<Model>[]` | The model classes, e.g. a module namespace. |

### setupModels()

```js
await adapter.setupModels()
```

For each model not yet initialized, converts its validation schema, which
throws for invalid schemas, calls [`setup()`](model.md#static-setup), awaits
[`initialize()`](model.md#static-initialize) and sets `isInitialized`. Called
on `'after:setup'`.

### getModel()

```js
const Book = adapter.getModel('Book')
```

Returns a model class by name, also trying `${name}Model` when the name doesn't
end in `Model`. Returns `Class<Model> | null`.

### findModel()

```js
const modelClass = adapter.findModel(modelClass => Book.isPrototypeOf(modelClass))
```

Returns the first model class the callback returns truthy for. Returns
`Class<Model> | null`.

## Database

### normalizeIdentifier()

```js
adapter.normalizeIdentifier('createdAt') // 'created_at' with `normalizeDbNames`
```

Converts a property name to its column name through Knex's `wrapIdentifier`.
Returns `string`.

### denormalizeIdentifier()

```js
adapter.denormalizeIdentifier('created_at') // 'createdAt'
```

Converts a column name to its property name through Knex's
`postProcessResponse`. Returns `string`.

### createDatabaseError()

```js
const error = adapter.createDatabaseError(dbError)
```

Wraps an Objection `DBError` in a [`DatabaseError`](errors.md), moving the SQL
query out of the message (kept with `log.errors.sql`). Returns
[`DatabaseError`](errors.md).

### deleteExpiredRecords()

```js
await adapter.deleteExpiredRecords()
```

Calls [`deleteExpiredRecords()`](model.md#static-deleteexpiredrecords) on every
model, each on its own, so that one failing doesn't stop the others, and then
throws their errors together in an `AggregateError`. Runs every
`deleteExpiredRecordsEvery` while the application is started, and can be called
directly, e.g. from a script. Returns `Promise<void>`.

## Assets

Most of these methods do nothing and return an empty result unless a model
named `Asset` or `AssetModel` is registered, see
[`AssetMixin`](model.md#assetmixin). Only `getAssetReferences()` and
`getAssetConfig()` work without it. Models with
[`static assets`](model.md#static-assets) call them from their hooks, and
`defineUploads()` of `@ditojs/objection` calls `createAssets()` for uploads.

### releaseUnusedAssets()

```js
const released = await adapter.releaseUnusedAssets({
  olderThan,
  transaction,
  concurrency
})
```

Removes the files and records of assets that are no longer referenced
(`count` 0) and unchanged for `assets.deleteUnusedAfter`, or never saved for
`assets.deleteUnsavedAfter`. Assets that data still references despite their
count are kept and get their count corrected, with a warning. The asset model
calls it from [`deleteExpiredRecords()`](model.md#static-deleteexpiredrecords).

#### Parameters

| Name          | Type                        | Description                                                                                                |
| ------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `olderThan`   | `string \| number \| false` | Overrides `deleteUnusedAfter` and `deleteUnsavedAfter`. `false` keeps the assets. Invalid durations throw. |
| `transaction` | `Transaction`               | Transaction to run in.                                                                                     |
| `concurrency` | `number`                    | Concurrent file removals. Default `8`.                                                                     |

Returns `Promise<Model[]>`: the released asset records. Files that failed to be
removed carry the `error`, which is also emitted as `'error'` on the
application.

### getAssetReferences()

```js
const references = await adapter.getAssetReferences({
  models,
  storage,
  keys,
  transaction
})
```

Finds every place in the data that stores an asset file, one reference for each
occurrence, as the reference counts count them. Throws for unknown model names.

#### Parameters

| Name          | Type          | Description                                  |
| ------------- | ------------- | -------------------------------------------- |
| `models`      | `string[]`    | Names of the models to search. Default: all. |
| `storage`     | `string`      | Only find files of this storage.             |
| `keys`        | `string[]`    | Only find files with these keys.             |
| `transaction` | `Transaction` | Transaction to run in.                       |

Returns `Promise<AssetReference[]>`: a reference for each occurrence, with the
file's `key`, the `file` itself, the `model` name, the record's `id`, the
`dataPath` of the file inside the record, e.g. `'photos/1'`, the `storage`
name, and the `config` of the model's asset data path that the file was found
through, e.g. `{ storage: 'photos', readDimensions: true }`.

### recountAssets()

```js
const { changed, missing, lost } = await adapter.recountAssets({
  dryRun,
  transaction
})
```

Sets the count of every asset to the number of its references, as
[`getAssetReferences()`](#getassetreferences) finds them, and creates the
missing assets of referenced files that their storage still has, as files
without assets can't be stored in other places, and throws for storages that
can't list their keys. It locks the assets while counting, unless it runs as a
dry run. Counts drift when writes skip the model hooks, e.g. deletes through
database cascades, scripts and seeds. The [`db:recount_assets`](#commands)
command runs it.

#### Parameters

| Name          | Type          | Description                       |
| ------------- | ------------- | --------------------------------- |
| `dryRun`      | `boolean`     | Only return what it would change. |
| `transaction` | `Transaction` | Transaction to run in.            |

Returns `Promise<{ changed, missing, lost }>`: `changed` holds `{ asset, count }` for
each asset whose count differs, with the asset as it was and the counted
`count`, `missing` holds `{ key, references }` for each referenced file without
an asset, and `lost` the same for referenced files that their storage doesn't
have anymore, which it only reports.

### findOrphanedFiles()

```js
const files = await adapter.findOrphanedFiles({
  storages,
  olderThan,
  remove,
  concurrency
})
```

Lists the files of the storages that have no asset record and no reference
in the data, and that haven't changed for `olderThan`. Removes them with
`remove`. It lists the files with [`storage.listFiles()`](storage.md#listfiles),
and throws for storages that can't list their files, and for unknown storages.
Only keys in the format that Dito.js generates count, so other files in the
folder or bucket of a storage are skipped, e.g. under S3 prefixes. Files of
other apps in the same folder or bucket can still count. The
[`db:find_orphaned_files`](#commands) command runs it.

Uploads and imports store their file before their asset record commits, so
`olderThan` needs to be longer than the longest upload or write transaction.
Only pass `0` when no writes run. Writes that skip the model hooks and
reference an old file without an asset record while it runs can lose the file.

#### Parameters

| Name          | Type               | Description                                        |
| ------------- | ------------------ | -------------------------------------------------- |
| `storages`    | `string[]`         | Names of the storages to check. Default: all.      |
| `olderThan`   | `string \| number` | Minimum time since the last change. Default `24h`. |
| `remove`      | `boolean`          | Remove the files.                                  |
| `concurrency` | `number`           | Concurrent file removals. Default `8`.             |

Returns `Promise<object[]>`: `{ storage, key, lastModified }` for each orphaned
file. Files that failed to be removed carry the `error`, which is also emitted
as `'error'` on the application. Errors serialize to `{}` in JSON, so map them
to their `message` for responses.

### createAssets()

```js
await adapter.createAssets(storage, files, count = 0, transaction?)
```

Inserts asset records for files, with the reference count `count`. Returns
`Promise<Model[]>`.

### handleAddedAndRemovedAssets()

```js
await adapter.handleAddedAndRemovedAssets(
  storage,
  addedFiles,
  removedFiles,
  changedFiles,
  transaction?,
  config?
)
```

Imports foreign files among the added and changed ones, and adjusts the
reference counts. Returns `Promise<AssetFile[]>`: the imported files. Each
occurrence of a file in `addedFiles` and `removedFiles` adds or removes one
reference. `config` is passed on to
[`addForeignAssets()`](#addforeignassets). Throws an `AssetError` when an added
file's asset was released in the meantime.

### addForeignAssets()

```js
await adapter.addForeignAssets(storage, files, transaction?, config?)
```

Imports files without asset records from their `data`, or their `url` if the
storage's `allowedImports` allow it (`file://` and HTTP URLs), and creates their
records. Files of assets in another storage are copied to `storage` under a new
key. Returns `Promise<AssetFile[]>`: the imported and copied files. `config` is
the entry of the model's [`assets`](model.md#static-assets): with `maxSize`, in
bytes or as a string like `'10MB'`, imports from URLs and copies of larger files
fail with an `AssetError`, and `readDimensions` and `readColorProfile` read the
attributes of the files, see [`storage.addFile()`](storage.md#addfile).

### handleModifiedAssets()

```js
await adapter.handleModifiedAssets(storage, files, transaction?, config?)
```

Replaces the stored content of existing assets whose files carry new `data`.
With `readDimensions` or `readColorProfile` in `config`, it reads the
attributes of the new content, also into the asset records. Returns
`Promise<AssetFile[]>`: the modified files.

### getAssetConfig()

```js
const config = adapter.getAssetConfig({ models?, normalizeDbNames? })
```

Returns the [`static assets`](model.md#static-assets) of the models (all by
default) as `{ [modelName]: { [column]: { [dataPath]: assetConfig } } }`, with
the names normalized when `normalizeDbNames` is set (default:
`knex.normalizeDbNames`). Throws for assets on relations. The
[`db:list_asset_config`](#dblist_asset_config) command prints it. Returns
`Record<string, Record<string, Record<string, object>>>`.

## Internal members

`logModels()` and `setupKnexLogging()`, and the members that implement
[`Adapter`](controllers.md#adapter) and
[`UsersAdapter`](auth.md#usersadapter), are internal helpers, and not part of
the types.

## CLI

`@ditojs/objection` installs the `dito` command for database tasks and an
interactive console:

```sh
dito <command> <module> [...args]
```

`<module>` is the path of a module whose default export the command works
on: an adapter, or a configuration object with a `knex` entry, from which the
command creates a Knex instance. The default export may also be a function that
returns either, or a promise of it. The module is imported with logging
silenced.

The `db:migrate`, `db:rollback`, `db:reset` and `db:unlock` commands need a
configuration, as they work on the Knex instance; the others need the
adapter. Projects usually wrap them in `package.json` scripts:

```json
{
  "scripts": {
    "console": "dito console ./src/server/adapter.js",
    "db:migrate": "dito db:migrate ./config/index.js",
    "db:rollback": "dito db:rollback ./config/index.js",
    "db:reset": "dito db:reset ./config/index.js",
    "db:unlock": "dito db:unlock ./config/index.js",
    "db:seed": "dito db:seed ./src/server/adapter.js",
    "db:create_migration": "dito db:create_migration ./src/server/adapter.js",
    "db:list_asset_config": "dito db:list_asset_config ./src/server/adapter.js",
    "db:recount_assets": "dito db:recount_assets ./src/server/adapter.js",
    "db:find_orphaned_files": "dito db:find_orphaned_files ./src/server/adapter.js",
    "db:delete_expired_records": "dito db:delete_expired_records ./src/server/adapter.js"
  }
}
```

Command names are camelized, so `db:create_migration`, `db:create-migration`
and `db:createMigration` are the same command. The process exits with `0`
when the command succeeds, and `1` with the error printed otherwise.

### Commands

| Command                     | Module        | Description                                                                                                                   |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `db:migrate`                | configuration | Runs all pending migrations, as Knex's `migrate.latest()`.                                                                    |
| `db:rollback`               | configuration | Rolls back the last batch of migrations.                                                                                      |
| `db:reset`                  | configuration | Rolls back all batches, then runs all migrations again.                                                                       |
| `db:unlock`                 | configuration | Frees the lock of the migrations table after an aborted migration.                                                            |
| `db:seed`                   | adapter       | Runs the seeds in the `seeds` folder.                                                                                         |
| `db:create_migration`       | adapter       | Creates a migration for the tables of models.                                                                                 |
| `db:list_asset_config`      | adapter       | Prints the asset configuration of models.                                                                                     |
| `db:recount_assets`         | adapter       | Recounts the references of all assets, see [`recountAssets()`](#recountassets). `--dry-run` only prints what it would change. |
| `db:find_orphaned_files`    | adapter       | Lists orphaned files, see [`findOrphanedFiles()`](#findorphanedfiles). Takes storages, `--older-than=`, `--remove`.           |
| `db:delete_expired_records` | adapter       | Sets up the application and runs [`deleteExpiredRecords()`](#deleteexpiredrecords) once. Fails when a model's deletion fails. |
| `console`                   | adapter       | Starts the application with an interactive console.                                                                           |

Migrations are read from the directory set in the `knex.migrations`
configuration, see [Knex](https://knexjs.org/guide/migrations.html).

#### db:seed

```sh
dito db:seed ./src/server/adapter.js
```

Runs the `.js` and `.json` files in the `seeds` folder of the application's
`basePath`, see [Seeds](../../guide/server/database.md). A file named after a
model, by its class name (`Book.js`) or by its name in plural or singular,
camel, snake or kebab case (`books.json`, `order_lines.js`,
`order-lines.json`), provides that model's data as an array of graphs: the
model's table is truncated (with `cascade`, so on PostgreSQL also the tables
that reference it), and the data inserted with `insertGraph()`, related
models with ids too. A `.js` file
can instead export a function, which receives `adapter.models`, returns the
created records, and truncates nothing. Seeds run in the order of their models
in `adapter.models`, seeds without a model last. A failing seed is logged, the
next one runs, and the command exits with `1` at the end:

```js
// seeds/authors.js
export default [
  { name: 'Ada Lovelace', books: [{ title: 'Notes' }] }
]
```

```js
// seeds/orders.js
export default async ({ Order, Customer }) => {
  const customer = await Customer.query().first()
  return Order.query().insert([{ customerId: customer.id }])
}
```

#### db:create_migration

```sh
dito db:create_migration ./src/server/adapter.js create_books Author Book
```

Arguments: the migration name, then the names of the models. Writes
`migrations/<timestamp>_<name>.js` to the application's `basePath`, with `up()`
creating the models' tables and the join tables of their many-to-many relations
(`BookGenre` with `bookId` and `genreId`, named like
[`through`](model.md#static-relations) names them, and snake-cased with
`normalizeDbNames`), and `down()` dropping them. It always writes to
`migrations`, also when `knex.migrations.directory` names another folder.
Columns are created from the [properties](model.md#static-properties) and their
`type` (or that of the definition a `$ref` names), `specificType`, `primary`,
`foreign`, `unique`, `index`, `unsigned`, `nullable`, `required`, `default` and
`description`; computed properties are left out. Review the generated migration before running it.

#### db:list_asset_config

```sh
dito db:list_asset_config ./src/server/adapter.js Book Author
```

Prints [`adapter.getAssetConfig()`](#getassetconfig) for the given
models, or all models without arguments, with database names.

#### db:find_orphaned_files

```sh
dito db:find_orphaned_files ./src/server/adapter.js covers --older-than=7d --remove
```

Prints [`adapter.findOrphanedFiles()`](#findorphanedfiles) for the given storages,
or all storages without arguments. `--older-than` sets the minimum age,
default `24h`, and `--remove` removes the files. Fails when a removal fails.

#### console

```sh
dito console ./src/server/adapter.js
```

Starts the application and a REPL. Its context holds `app`, `adapter`,
`objection` and every model by name. Promises are awaited, so queries can be
written as expressions:

```text
dito > book = Book.query().findOne({ title: 'Notes' })
dito > book.$patch({ price: 12.5 })
```

The commands `.models` and `.usage` list the models and the available
references. The history is kept in `.console_history` in the current
directory. Exiting stops the application.
