# `class` Application

```js
import { Application } from '@ditojs/app'
```

`Application` is the root of a Dito.js server: it holds the configuration,
keeps the registries of storages, services and [adapters](adapter.md), and
starts and stops the services and adapters. It serves no requests: the APIs of
[`@ditojs/server`](controllers.md) do. The models and the database belong to
the adapters passed to the application.

Its event methods are Dito.js' asynchronous event emitter, see
[Event methods](#event-methods).

## Constructor

```js
const app = new Application({
  basePath,
  config,
  events,
  services,
  adapters
})
```

Creates the application, sets up the logger, adds the storages from
`config.storages` and the passed services, and attaches the passed adapters.
Nothing is initialized until [`setup()`](#setup) or [`start()`](#start) is
called. All options are optional.

#### Parameters

| Name       | Type                                        | Description                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `basePath` | `string`                                    | The project directory: disk storage paths are resolved against it, and [`db:seed`](adapter.md#dbseed) and [`db:create_migration`](adapter.md#dbcreate_migration) use its `seeds` and `migrations` folders. Default: `process.cwd()`. |
| `config`   | [`ApplicationConfig`](#applicationconfig)   | The configuration.                                                                                                                                                                                                                   |
| `events`   | `Record<string, Function \| Function[]>`    | Event listeners, keyed by event name. Several comma-separated names may share one key. See [Events](#events).                                                                                                                        |
| `services` | `Record<string, Service \| Class<Service>>` | Services to add, see [`addServices()`](#addservices).                                                                                                                                                                                |
| `adapters` | `Record<string, AppAdapter>`                | Database adapters by name (e.g. `{ main: adapter }`), attached to the application and exposed on `app.adapters`.                                                                                                                     |

#### Example

```js
// src/server/app.js
const app = new Application({ config, services, adapters: { main: adapter } })
export default app
```

See [Application](../../guide/server/application.md) for the whole file.

## ApplicationConfig

The `config` object passed to the constructor, see
[Configuration](../../guide/server/configuration.md). Extend it through module
augmentation of `ApplicationConfig` for project-specific settings.

| Key        | Type                                      | Default   | Description                                                                                                                                                            |
| ---------- | ----------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`      | `'production' \| 'development' \| string` |           | The environment. Dito.js doesn't read it: it is there for the app's own code.                                                                                          |
| `log`      | `object \| false`                         | `{}`      | Logging options, see [`config.log`](#configlog). `false`, `log.silent` or the env variable `DITO_SILENT` clear them. Errors emitted on the app are still logged then.  |
| `logger`   | `object`                                  | see below | [Pino](https://getpino.io/) options, plus `prettyPrint` with [pino-pretty](https://github.com/pinojs/pino-pretty) options. Default level `'info'`, pretty printing on. |
| `app`      | `object`                                  |           | Paths and keys, see [`config.app`](#configapp).                                                                                                                        |
| `storages` | `Record<string, StorageConfig>`           |           | Storage configurations by name, see [Storage](storage.md).                                                                                                             |
| `services` | `Record<string, object \| boolean>`       |           | Service configurations by service name. `true` uses the defaults of the service, `false` removes it. Each added service needs an entry.                                |

### config.log

| Key      | Type                    | Default | Description                                                                             |
| -------- | ----------------------- | ------- | --------------------------------------------------------------------------------------- |
| `silent` | `boolean`               | `false` | Like `log: false`: turns off what the [adapter](adapter.md#log) logs.                   |
| `errors` | `boolean \| { stack? }` | `true`  | `false` stops logging the errors emitted on the app. `stack: false`: omit stack traces. |

The [adapter](adapter.md#log) takes its own `log` option, for what it logs.

### config.app

| Key    | Type       | Default | Description                                                                                                                                                                       |
| ------ | ---------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keys` | `string[]` |         | The secrets that sign uploaded files, of which the first is used, see [Signatures](../../guide/server/storages.md#signatures). Removed from `app.config`, and kept as `app.keys`. |

## Properties

| Name             | Type                         | Description                                                                                                                                                                                    |
| ---------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`       | `string`                     | The project directory, see the [constructor](#constructor).                                                                                                                                    |
| `config`         | `ApplicationConfig`          | The configuration, with the defaults of `logger` merged in and `app.keys` removed.                                                                                                             |
| `keys`           | `string[] \| undefined`      | The `app.keys` of the configuration.                                                                                                                                                           |
| `isRunning`      | `boolean`                    | Whether the application is started.                                                                                                                                                            |
| `storages`       | `Record<string, Storage>`    | Storages by name. Augment `ApplicationStorages` for typed access.                                                                                                                              |
| `services`       | `Record<string, Service>`    | Services by name. Augment `ApplicationServices` for typed access.                                                                                                                              |
| `adapters`       | `Record<string, AppAdapter>` | Adapters by name. Augment `ApplicationAdapters` for typed access.                                                                                                                              |
| `logger`         | `pino.Logger`                | The application's logger.                                                                                                                                                                      |
| `requestStorage` | `AsyncLocalStorage`          | The async local storage that carries the request locals: through transacted actions, and through requests that the app runs with it, see [Serving](../../guide/server/controllers.md#serving). |
| `requestLocals`  | `{ logger?, transaction? }`  | The locals of the current request: its `logger`, and the `transaction` of a transacted action that runs through the [adapter](adapter.md). `{}` elsewhere.                                     |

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
services, [adapters](adapter.md#lifecycle), and then emits `'after:setup'`. Can
be called repeatedly; only new entries are initialized. Called by
[`start()`](#start). Returns `Promise<void>`.

### start()

```js
await app.start()
```

Calls [`setup()`](#setup), emits `'before:start'` (which starts the services),
sets `isRunning` and emits `'after:start'`.
When a service fails to start, it emits `'after:stop'`, which stops the
services, and throws the error. Returns `Promise<void>`.

[`serve()`](controllers.md#serve) of `@ditojs/server/node` calls `start()` and
[`stop()`](#stop) for the applications in its `services`.

### stop()

```js
await app.stop(timeout)
```

Emits `'before:stop'`, clears `isRunning`, and emits `'after:stop'` (which
stops the services). Rejects if the application isn't running.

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

## Events

Listen through the `events` constructor option, or `app.on()`. Listeners may
be async; `emit()` awaits them.

| Event            | Arguments | Emitted                                                                                                                                                                                               |
| ---------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'after:setup'`  |           | At the end of `setup()`.                                                                                                                                                                              |
| `'before:start'` |           | In `start()`, after `setup()`.                                                                                                                                                                        |
| `'after:start'`  |           | At the end of `start()`.                                                                                                                                                                              |
| `'before:stop'`  |           | At the start of `stop()`.                                                                                                                                                                             |
| `'after:stop'`   |           | At the end of `stop()`, and when `start()` fails.                                                                                                                                                     |
| `'error'`        | `error`   | On errors of work that nobody awaits: the timer of the adapter's [`deleteExpiredRecords()`](adapter.md#deleteexpiredrecords), failed removals of files, and uploaded images whose size can't be read. |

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

## Setup methods

The constructor calls these once. Override them to change what they set up.

### setupLogger()

```js
app.setupLogger()
```

Creates the Pino logger from `config.logger`, pretty printed through pino-pretty
when `prettyPrint` is set. _Hook._

## Internal members

`fixModuleClassNames()` is an internal helper of the methods above, and not
part of the types.
