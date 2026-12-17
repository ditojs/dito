# `class` Application

```js
import { Application } from '@ditojs/app'
```

`Application` is the root of a Dito.js server: it holds the configuration and
the Knex instance, keeps the registries of storages, services and models, and
starts and stops the services. It serves no requests: the APIs of
[`@ditojs/server`](controllers.md) do, and reach its models through
`createObjectionAdapter(app)`.

Its event methods are Dito.js' asynchronous event emitter, see
[Event methods](#event-methods).

## Constructor

```js
const app = new Application({
  basePath,
  config,
  validator,
  events,
  services,
  models
})
```

Creates the application, sets up the logger and Knex, and adds the storages
from `config.storages` and the passed services and models. Nothing is
initialized until [`setup()`](#setup) or [`start()`](#start) is called. All
options are optional.

#### Parameters

| Name        | Type                                             | Description                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`  | `string`                                         | The project directory: disk storage paths are resolved against it, and [`db:seed`](#dbseed) and [`db:create_migration`](#dbcreate_migration) use its `seeds` and `migrations` folders. Default: `process.cwd()`. |
| `config`    | [`ApplicationConfig`](#applicationconfig)        | The configuration.                                                                                                                                                                                               |
| `validator` | [`Validator`](validator.md)                      | A custom validator. Default: `new Validator()`.                                                                                                                                                                  |
| `events`    | `Record<string, Function \| Function[]>`         | Event listeners, keyed by event name. Several comma-separated names may share one key. See [Events](#events).                                                                                                    |
| `services`  | `Record<string, Service \| Class<Service>>`      | Services to add, see [`addServices()`](#addservices).                                                                                                                                                            |
| `models`    | `Record<string, Class<Model>> \| Class<Model>[]` | Models to add, see [`addModels()`](#addmodels).                                                                                                                                                                  |

#### Example

```js
// src/server/app.js
const app = new Application({ config, models, services })
export default app
```

See [Application](../../guide/server/application.md) for the whole file.

## ApplicationConfig

The `config` object passed to the constructor, see
[Configuration](../../guide/server/configuration.md). Extend it through module
augmentation of `ApplicationConfig` for project-specific settings.

| Key                         | Type                                      | Default   | Description                                                                                                                                                                                                                                           |
| --------------------------- | ----------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`                       | `'production' \| 'development' \| string` |           | The environment. Dito.js doesn't read it: it is there for the app's own code.                                                                                                                                                                         |
| `log`                       | `object \| false`                         | `{}`      | Logging options, see [`config.log`](#configlog). `false`, `log.silent` or the env variable `DITO_SILENT` clear all of them. Errors emitted on the app are still logged then.                                                                          |
| `logger`                    | `object`                                  | see below | [Pino](https://getpino.io/) options, plus `prettyPrint` with [pino-pretty](https://github.com/pinojs/pino-pretty) options. Default level `'info'`, pretty printing on.                                                                                |
| `app`                       | `object`                                  |           | Paths, sessions, credentials and keys, see [`config.app`](#configapp).                                                                                                                                                                                |
| `knex`                      | `object`                                  |           | The [Knex configuration](https://knexjs.org/guide/#configuration-options), plus `normalizeDbNames` and `typeParsers`. Knex is only set up when `knex.client` is set.                                                                                  |
| `knex.normalizeDbNames`     | `boolean \| object`                       | `false`   | Maps camelCase property names to snake_case columns through Objection's `knexSnakeCaseMappers()`; an object passes options to it.                                                                                                                     |
| `knex.typeParsers`          | `Record<number, (value) => any>`          |           | PostgreSQL type parsers by type OID, applied when `knex.client` is `'postgresql'`. Parsers for `numeric` (1700) and `int8` (20) also install the matching array parsers.                                                                              |
| `storages`                  | `Record<string, StorageConfig>`           |           | Storage configurations by name, see [Storage](storage.md).                                                                                                                                                                                            |
| `services`                  | `Record<string, object \| boolean>`       |           | Service configurations by service name. `true` uses the defaults of the service, `false` removes it. Each added service needs an entry.                                                                                                               |
| `assets.deleteUnusedAfter`  | `string \| number \| false`               | `'24h'`   | Minimum age of unused assets without changes before they are deleted, at the next run of [`deleteExpiredRecords()`](#deleteexpiredrecords). `false` keeps them. Strings are parsed by [parse-duration](https://www.npmjs.com/package/parse-duration). |
| `assets.deleteUnsavedAfter` | `string \| number \| false`               | `'24h'`   | Minimum age of uploaded but never saved assets before they are deleted, like `deleteUnusedAfter`. Must not be `0`.                                                                                                                                    |

### config.log

| Key         | Type                                 | Default | Description                                                                                                                                                                               |
| ----------- | ------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`    | `boolean \| string \| string[]`      | `false` | Logs the JSON schemas of all models (`true`), or of the named models.                                                                                                                     |
| `relations` | `boolean \| string \| string[]`      | `false` | Logs the relation mappings of all models (`true`), or of the named models.                                                                                                                |
| `sql`       | `boolean`                            | `false` | Logs SQL queries with bindings and durations.                                                                                                                                             |
| `silent`    | `boolean`                            | `false` | Clears all `log` options, like `log: false`.                                                                                                                                              |
| `errors`    | `boolean \| { sql?, stack?, json? }` | `true`  | `false` stops logging the errors emitted on the app. `sql`: keep the SQL query in database errors. `stack: false`: omit stack traces. `json`: keep the invalid data in validation errors. |

### config.app

| Key                         | Type                        | Default | Description                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `normalizePaths`            | `boolean`                   | `false` | Hyphenates the camelCase names in paths (`relatedBooks` → `related-books`), see [`normalizePath()`](#normalizepath).                                                                                                                                                                                                                                                                            |
| `keys`                      | `string[]`                  |         | The secrets that sign uploaded files, of which the first is used, see [Signatures](../../guide/server/storages.md#signatures). Removed from `app.config`, and kept as `app.keys`.                                                                                                                                                                                                               |
| `deleteExpiredRecordsEvery` | `string \| number \| false` | `'1h'`  | How often [`deleteExpiredRecords()`](#deleteexpiredrecords) runs, only in apps that call [`start()`](#start), first one interval after it, at most 24 days (Node's timers can't wait longer). `false` never runs it. Apps that don't start the application, e.g. short-lived processes, call `deleteExpiredRecords()` themselves or run [`db:delete_expired_records`](#commands) on a schedule. |
| `session.modelClass`        | `string \| Class<Model>`    |         | The model that stores the sessions of users, e.g. one using [`SessionMixin`](model.md#sessionmixin), or its name.                                                                                                                                                                                                                                                                               |
| `authentication`            | `object`                    |         | See [`config.app.authentication`](#configappauthentication).                                                                                                                                                                                                                                                                                                                                    |

### config.app.authentication

```js
app: {
  session: { modelClass: 'Session' },
  authentication: {
    credentials: { modelClass: 'Credential' }
  }
}
```

| Key                      | Type                     | Description                                                                                                                                      |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `credentials.modelClass` | `string \| Class<Model>` | The model that stores the credentials of all user models, e.g. their passkeys, using [`CredentialMixin`](model.md#credentialmixin), or its name. |

`createObjectionAdapter(app)` reads both models for the users of
`@ditojs/auth`, see [Users](../../guide/server/users.md).

## Properties

| Name             | Type                           | Description                                                                                                                                  |
| ---------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`       | `string`                       | The project directory, see the [constructor](#constructor).                                                                                  |
| `config`         | `ApplicationConfig`            | The configuration, with the defaults of `logger` and `assets` merged in and `app.keys` removed.                                              |
| `keys`           | `string[] \| undefined`        | The `app.keys` of the configuration.                                                                                                         |
| `knex`           | `Knex`                         | The Knex instance.                                                                                                                           |
| `isRunning`      | `boolean`                      | Whether the application is started.                                                                                                          |
| `validator`      | [`Validator`](validator.md)    | The shared validator of all models.                                                                                                          |
| `storages`       | `Record<string, Storage>`      | Storages by name. Augment `ApplicationStorages` for typed access.                                                                            |
| `services`       | `Record<string, Service>`      | Services by name. Augment `ApplicationServices` for typed access.                                                                            |
| `models`         | `Record<string, Class<Model>>` | Model classes by class name.                                                                                                                 |
| `logger`         | `pino.Logger`                  | The application's logger.                                                                                                                    |
| `requestStorage` | `AsyncLocalStorage`            | The async local storage that carries the request locals through transacted actions.                                                          |
| `requestLocals`  | `{ transaction? }`             | The locals of the current request: the `transaction` of a transacted action that runs through `createObjectionAdapter(app)`. `{}` elsewhere. |

#### Example

```js
// Somewhere deep in a service, run a query in the transaction of the request:
const { transaction } = this.app.requestLocals
await Book.query(transaction).patch({ isAvailable: false }).where('id', id)
```

## useApp()

```js
import { useApp } from '@ditojs/app'

const app = useApp()
```

Returns the application of the process, for code that has no `app` of its own,
see [Accessing the application](../../guide/server/application.md#accessing-the-application).
Throws if no application was created yet, or multiple were.

## Lifecycle

### setup()

```js
await app.setup()
```

Initializes everything added and not yet initialized, in this order: storages,
services, models. Can be called repeatedly; only new entries are initialized.
Called by [`start()`](#start). Returns `Promise<void>`.

### start()

```js
await app.start()
```

Calls [`setup()`](#setup), emits `'before:start'` (which starts the services),
sets `isRunning`, starts the timer of
[`deleteExpiredRecords()`](#deleteexpiredrecords) and emits `'after:start'`.
When a service fails to start, it emits `'after:stop'`, which stops the
services, and throws the error. Returns `Promise<void>`.

[`serve()`](controllers.md#serve) of `@ditojs/server/node` calls `start()` and
[`stop()`](#stop) for the applications in its `services`.

### stop()

```js
await app.stop(timeout)
```

Stops the timer of [`deleteExpiredRecords()`](#deleteexpiredrecords), emits
`'before:stop'`, clears `isRunning`, and emits `'after:stop'` (which stops the
services). Rejects if the application isn't running.

#### Parameters

| Name      | Type     | Description                                                     |
| --------- | -------- | --------------------------------------------------------------- |
| `timeout` | `number` | Milliseconds after which stopping rejects. `0` (default): none. |

Returns `Promise<void>`.

### execute()

```js
await app.execute()
```

Calls [`start()`](#start), and on failure logs the error and exits the process
with code `-1`. Returns `Promise<void>`.

### deleteExpiredRecords()

```js
await app.deleteExpiredRecords()
```

Calls [`deleteExpiredRecords()`](model.md#static-deleteexpiredrecords) on every
model, each on its own, so that one failing doesn't stop the others, and then
throws their errors together in an `AggregateError`. Runs every
`config.app.deleteExpiredRecordsEvery` while the application is started, which
emits the errors as `'error'` events, and can be called directly, e.g. from a
script. Returns `Promise<void>`. _Hook._

## Events

Listen through the `events` constructor option, or `app.on()`. Listeners may
be async; `emit()` awaits them.

| Event            | Arguments | Emitted                                                                                                                                              |
| ---------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'before:start'` |           | In `start()`, after `setup()`.                                                                                                                       |
| `'after:start'`  |           | At the end of `start()`.                                                                                                                             |
| `'before:stop'`  |           | At the start of `stop()`.                                                                                                                            |
| `'after:stop'`   |           | At the end of `stop()`, and when `start()` fails.                                                                                                    |
| `'error'`        | `error`   | On errors of work that nobody awaits: the timer of `deleteExpiredRecords()`, failed removals of files, and uploaded images whose size can't be read. |

The errors of requests aren't emitted: they go to `onError` of
[`createApi()`](controllers.md#createapi).

```js
const app = new Application({
  config,
  events: {
    'after:start'() {
      this.logger.info('The bookshop is open')
    },
    'before:stop, after:stop'() {
      // One listener for several events.
    }
  }
})
```

## Event methods

The same asynchronous emitter, based on
[EventEmitter2](https://github.com/EventEmitter2/EventEmitter2) with `:` as
delimiter, is mixed into applications and model classes. Besides
the methods below, EventEmitter2's other methods are available, e.g.
`listenerCount()` and `waitFor()`.

### on()

```js
app.on(event, listener)
app.on([event, …], listener)
app.on({ [event]: listener })
```

Adds a listener to one event, to several events, or listeners by event name.
Returns the emitter.

### off()

```js
app.off(event, listener)
app.off([event, …], listener)
app.off({ [event]: listener })
```

Removes listeners, with the same arguments as `on()`.

### once()

```js
app.once(event, listener)
```

Adds a listener that is removed after its first call, with the same arguments
as `on()`.

### emit()

```js
const results = await app.emit(event, ...args)
```

Calls the listeners of `event` with `args`, awaits them, and resolves to their
return values. Events of your own work too:

```js
app.on('order:placed', async order => {
  await app.services.mail.sendConfirmation(order)
})
await app.emit('order:placed', order)
```

Returns `Promise<any[]>`.

## Storages

### addStorage()

```js
app.addStorage(config, name)
app.addStorage(storage, name?)
```

Adds a storage from its configuration, created by the storage class registered
for `config.type` as `new StorageClass(app, name, config)`, or adds a storage
instance, renamed to `name` when given. Throws for unknown types and storages
without a name. Values that are neither are ignored, returning `null`.

#### Parameters

| Name     | Type                       | Description                                                     |
| -------- | -------------------------- | --------------------------------------------------------------- |
| `config` | `StorageConfig \| Storage` | A configuration (`{ type: 'disk' \| 's3', … }`) or an instance. |
| `name`   | `string`                   | The storage's name.                                             |

Returns [`Storage`](storage.md) `| null`.

### addStorages()

```js
app.addStorages({ [name]: config })
```

Adds several storages under their keys, see [`addStorage()`](#addstorage).
Called by the constructor with `config.storages`.

### setupStorages()

```js
await app.setupStorages()
```

Calls `await storage.setup()` and `await storage.initialize()` on all storages
not yet initialized, and sets their `isInitialized`.

### getStorage()

```js
const storage = app.getStorage(name)
```

Returns the storage registered under `name`. Returns [`Storage`](storage.md) `|
null`.

## Services

### addService()

```js
app.addService(service, name?)
```

Adds a service under its `name`. A class is instantiated as
`new ServiceClass(app, name)`; without `name`, the service names itself from
its class name (`MailService` → `mail`). An instance keeps the name it was
created with, `name` is ignored. Throws for anything else.

#### Parameters

| Name      | Type                        | Description                    |
| --------- | --------------------------- | ------------------------------ |
| `service` | `Service \| Class<Service>` | The service class or instance. |
| `name`    | `string`                    | The name of a service class.   |

### addServices()

```js
app.addServices({ [name]: service })
```

Adds several services, see [`addService()`](#addservice). Classes are named by
their keys.

```js
app.addServices({ mail: MailService })
```

### setupServices()

```js
await app.setupServices()
```

For each service not yet initialized: throws if `config.services` has no entry
for it, removes it if the entry is `false`, else calls
`service.configure(config)`, registers `start()` / `stop()` for
`'before:start'` / `'after:stop'`, awaits `service.initialize()` and sets its
`isInitialized`. See [Service](service.md).

### getService()

```js
const service = app.getService(name)
```

Returns the service registered under `name`. Returns [`Service`](service.md) `|
null`.

### findService()

```js
const service = app.findService(service => service instanceof MailService)
```

Returns the first service the callback returns truthy for. Returns
[`Service`](service.md) `| null`.

## Models

### addModel()

```js
app.addModel(modelClass)
```

Adds a model class, see [`addModels()`](#addmodels).

### addModels()

```js
app.addModels({ Book, Author })
```

Adds model classes under their class names, calls each one's
[`configure(app)`](model.md#static-configure), then adds their JSON schemas to
the validator, so that the foreign keys of relations are included regardless of
the order of the models. Logs schemas and relations as set in
[`config.log`](#configlog). Throws for values that aren't model classes.

#### Parameters

| Name     | Type                                             | Description                                 |
| -------- | ------------------------------------------------ | ------------------------------------------- |
| `models` | `Record<string, Class<Model>> \| Class<Model>[]` | The model classes, e.g. a module namespace. |

### setupModels()

```js
await app.setupModels()
```

For each model not yet initialized, calls [`setup()`](model.md#static-setup),
awaits [`initialize()`](model.md#static-initialize) and sets
`isInitialized`.

### getModel()

```js
const Book = app.getModel('Book')
```

Returns a model class by name, also trying `${name}Model` when the name doesn't
end in `Model`. Returns `Class<Model> | null`.

### findModel()

```js
const modelClass = app.findModel(modelClass => Book.isPrototypeOf(modelClass))
```

Returns the first model class the callback returns truthy for. Returns
`Class<Model> | null`.

## Paths

### normalizePath()

```js
app.normalizePath('relatedBooks') // 'related-books' with `app.normalizePaths`
```

Hyphenates a camelCase path when `config.app.normalizePaths` is set, else
returns it unchanged. Model controllers name the paths of their relations and
uploads with it. Returns `string`.

## Database

### normalizeIdentifier()

```js
app.normalizeIdentifier('createdAt') // 'created_at' with `normalizeDbNames`
```

Converts a property name to its column name through Knex's `wrapIdentifier`.
Returns `string`.

### denormalizeIdentifier()

```js
app.denormalizeIdentifier('created_at') // 'createdAt'
```

Converts a column name to its property name through Knex's
`postProcessResponse`. Returns `string`.

## Validation

### compileJsonSchema()

```js
const validate = app.compileJsonSchema(jsonSchema, options?)
```

Compiles a plain JSON schema with the app's [validator](validator.md). Returns
`ValidateFunction | null`: `null` without a schema.

### compileDitoSchema()

```js
const validate = app.compileDitoSchema(schema, options?)
```

Like `compileJsonSchema()`, but takes Dito.js' schema format of model
properties, with `required: true`, the types `date`, `datetime`, `timestamp`
and `text`, and model names as types.

### compileParametersValidator()

```js
const { list, schema, asObject, dataName, validate } =
  app.compileParametersValidator(parameters, options?)
```

Compiles the parameters of functions, e.g. of model filters, given as an
object of schemas by name (the function receives one object) or an array of
schemas with `name` (the function receives separate arguments). Types are
coerced, arrays included. Returns
`CompiledParametersValidator`: `{ list, schema, asObject, dataName, validate,
hasModelRefs }`.

### createValidationError()

```js
throw app.createValidationError({ type, message, errors, options, json })
```

Creates a [`ValidationError`](errors.md) from Ajv errors. `json` is only kept
with `log.errors.json`. _Hook._ Returns [`ValidationError`](errors.md).

### createDatabaseError()

```js
const error = app.createDatabaseError(dbError)
```

Wraps an Objection `DBError` in a [`DatabaseError`](errors.md), moving the SQL
query out of the message (kept with `log.errors.sql`). _Hook._ Returns
[`DatabaseError`](errors.md).

## Errors and logging

### logError()

```js
app.logError(error)
```

Logs an error: errors with a status below 500 at level `info`, others at
`error`. The app calls it for its `'error'` events, unless `log.errors` is
`false`. _Hook._

### formatError()

```js
const formatted = app.formatError(error)
```

Prepares an error for logging: drops its `headers`, and the stack and cause with
`log.errors.stack === false`; formats it with `util.inspect()` when pretty
printing. _Hook._ Returns `unknown`: the error copy, or a string when pretty
printing.

## Assets

These methods do nothing and return `[]` unless a model named `Asset` or
`AssetModel` is registered, see [`AssetMixin`](model.md#assetmixin). Models
with [`static assets`](model.md#static-assets) call them from their hooks, and
`defineUploads()` of `@ditojs/objection` calls `createAssets()` for uploads.

### releaseUnusedAssets()

```js
const released = await app.releaseUnusedAssets({
  olderThan,
  transaction,
  concurrency
})
```

Removes the files and records of assets that are no longer referenced
(`count` 0) and unchanged for `assets.deleteUnusedAfter`, or never saved for
`assets.deleteUnsavedAfter`. Assets that data still references despite their
count are kept and get their count corrected, with a warning. The asset model
calls it from [`deleteExpiredRecords()`](#deleteexpiredrecords).

#### Parameters

| Name          | Type                        | Description                                                                                                |
| ------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `olderThan`   | `string \| number \| false` | Overrides `deleteUnusedAfter` and `deleteUnsavedAfter`. `false` keeps the assets. Invalid durations throw. |
| `transaction` | `Transaction`               | Transaction to run in.                                                                                     |
| `concurrency` | `number`                    | Concurrent file removals. Default `8`.                                                                     |

Returns `Promise<Model[]>`: the released asset records. Files that failed to be
removed carry the `error`, which is also emitted as `'error'`.

### getAssetReferences()

```js
const references = await app.getAssetReferences({
  models,
  storage,
  keys,
  transaction
})
```

Finds every place in the data that stores an asset file, one reference for each
occurrence, as the reference counts count them.

#### Parameters

| Name          | Type          | Description                                  |
| ------------- | ------------- | -------------------------------------------- |
| `models`      | `string[]`    | Names of the models to search. Default: all. |
| `storage`     | `string`      | Only find files of this storage.             |
| `keys`        | `string[]`    | Only find files with these keys.             |
| `transaction` | `Transaction` | Transaction to run in.                       |

Returns `Promise<object[]>`: a reference for each occurrence, with the file's
`key`, the `file` itself, the `model` name, the record's `id`, the `dataPath` of
the file inside the record, e.g. `'photos/1'`, the `storage` name, and the
`config` of the model's asset data path that the file was found through, e.g.
`{ storage: 'photos', readDimensions: true }`.

### recountAssets()

```js
const { changed, missing, lost } = await app.recountAssets({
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
const files = await app.findOrphanedFiles({
  storages,
  olderThan,
  remove,
  concurrency
})
```

Lists the files of the storages that have no asset record and no reference
in the data, and that haven't changed for `olderThan`. Removes them with
`remove`. It lists the files with [`storage.listFiles()`](storage.md#listfiles),
and throws for storages that can't list their files. Only keys in the format
that Dito.js generates count, so other files in the folder or bucket of a
storage are skipped, e.g. under S3 prefixes. Files of other apps in the same
folder or bucket can still count. The [`db:find_orphaned_files`](#commands) command runs it.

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
as `'error'`. Errors serialize to `{}` in JSON, so map them to their `message`
for responses.

### createAssets()

```js
await app.createAssets(storage, files, count = 0, transaction?)
```

Inserts asset records for files, with the reference count `count`. Returns
`Promise<Model[]>`.

### handleAddedAndRemovedAssets()

```js
await app.handleAddedAndRemovedAssets(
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
[`addForeignAssets()`](#addforeignassets). Throws an `AssetError` when an added file's asset was released in the
meantime.

### addForeignAssets()

```js
await app.addForeignAssets(storage, files, transaction?, config?)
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
await app.handleModifiedAssets(storage, files, transaction?, config?)
```

Replaces the stored content of existing assets whose files carry new `data`.
With `readDimensions` or `readColorProfile` in `config`, it reads the
attributes of the new content, also into the asset records. Returns
`Promise<AssetFile[]>`: the modified files.

### getAssetConfig()

```js
const config = app.getAssetConfig({ models?, normalizeDbNames? })
```

Returns the [`static assets`](model.md#static-assets) of the models (all by
default) as `{ [modelName]: { [column]: { [dataPath]: assetConfig } } }`, with
the names normalized when `normalizeDbNames` is set (default:
`knex.normalizeDbNames`). Throws for assets on relations. The
[`db:list_asset_config`](#dblist_asset_config) command prints it. Returns
`Record<string, Record<string, Record<string, object>>>`.

## Setup methods

The constructor calls these once. Override them to change what they set up.

### setupLogger()

```js
app.setupLogger()
```

Creates the Pino logger from `config.logger`, pretty printed through pino-pretty
when `prettyPrint` is set. _Hook._

### setupKnex()

```js
app.setupKnex()
```

Creates the Knex instance from `config.knex` when `knex.client` is set, with the
snake case mappers and type parsers, and SQL logging with `log.sql`. _Hook._

## Internal members

`fixModuleClassNames()`, `logModels()` and `setupKnexLogging()` are internal
helpers of the methods above, and not part of the types.

## CLI

`@ditojs/app` installs the `dito` command for database tasks and an
interactive console:

```sh
dito <command> <module> [...args]
```

`<module>` is the path of a module whose default export the command works
on: an [`Application`](#class-application), or a configuration object with a
`knex` entry, from which the command creates a Knex instance. The default
export may also be a function that returns either, or a promise of it. The
module is imported with logging silenced.

The `db:migrate`, `db:rollback`, `db:reset` and `db:unlock` commands need a
configuration, as they work on the Knex instance; the others need the
application. Projects usually wrap them in `package.json` scripts:

```json
{
  "scripts": {
    "console": "dito console ./src/server/app.js",
    "db:migrate": "dito db:migrate ./config/index.js",
    "db:rollback": "dito db:rollback ./config/index.js",
    "db:reset": "dito db:reset ./config/index.js",
    "db:unlock": "dito db:unlock ./config/index.js",
    "db:seed": "dito db:seed ./src/server/app.js",
    "db:create_migration": "dito db:create_migration ./src/server/app.js",
    "db:list_asset_config": "dito db:list_asset_config ./src/server/app.js",
    "db:recount_assets": "dito db:recount_assets ./src/server/app.js",
    "db:find_orphaned_files": "dito db:find_orphaned_files ./src/server/app.js",
    "db:delete_expired_records": "dito db:delete_expired_records ./src/server/app.js"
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
| `db:seed`                   | application   | Runs the seeds in the `seeds` folder.                                                                                         |
| `db:create_migration`       | application   | Creates a migration for the tables of models.                                                                                 |
| `db:list_asset_config`      | application   | Prints the asset configuration of models.                                                                                     |
| `db:recount_assets`         | application   | Recounts the references of all assets, see [`recountAssets()`](#recountassets). `--dry-run` only prints what it would change. |
| `db:find_orphaned_files`    | application   | Lists orphaned files, see [`findOrphanedFiles()`](#findorphanedfiles). Takes storages, `--older-than=`, `--remove`.           |
| `db:delete_expired_records` | application   | Sets up the application and runs [`deleteExpiredRecords()`](#deleteexpiredrecords) once. Fails when a model's deletion fails. |
| `console`                   | application   | Starts the application with an interactive console.                                                                           |

Migrations are read from the directory set in the `knex.migrations`
configuration, see [Knex](https://knexjs.org/guide/migrations.html).

#### db:seed

```sh
dito db:seed ./src/server/app.js
```

Runs the `.js` and `.json` files in the `seeds` folder of the application's
`basePath`, see [Seeds](../../guide/server/database.md). A file named after a
model, by its class name (`Book.js`) or by its name in plural or singular,
camel, snake or kebab case (`books.json`, `order_lines.js`,
`order-lines.json`), provides that model's data as an array of graphs: the
model's table is truncated (with `cascade`, so on PostgreSQL also the tables
that reference it), and the data inserted with `insertGraph()`, related
models with ids too. A `.js` file
can instead export a function, which receives `app.models`, returns the
created records, and truncates nothing. Seeds run in the order of their models
in `app.models`, seeds without a model last. A failing seed is logged, the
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
dito db:create_migration ./src/server/app.js create_books Author Book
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
dito db:list_asset_config ./src/server/app.js Book Author
```

Prints [`app.getAssetConfig()`](#getassetconfig) for the given
models, or all models without arguments, with database names.

#### db:find_orphaned_files

```sh
dito db:find_orphaned_files ./src/server/app.js covers --older-than=7d --remove
```

Prints [`app.findOrphanedFiles()`](#findorphanedfiles) for the given storages,
or all storages without arguments. `--older-than` sets the minimum age,
default `24h`, and `--remove` removes the files. Fails when a removal fails.

#### console

```sh
dito console ./src/server/app.js
```

Starts the application and a REPL. Its context holds `app`, `objection` and
every model by name. Promises are awaited, so queries can be written as
expressions:

```text
dito > book = Book.query().findOne({ title: 'Notes' })
dito > book.$patch({ price: 12.5 })
```

The commands `.models` and `.usage` list the models and the available
references. The history is kept in `.console_history` in the current
directory. Exiting stops the application.
