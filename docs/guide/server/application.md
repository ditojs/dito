# Application

`Application` is the root of a Dito.js server. It holds the configuration, and
keeps the storages, services and [adapters](#the-adapter) of the app. It
doesn't handle requests: the controllers of an API do. The models and the
database belong to the adapters passed to the application, see
[Controllers](controllers.md). A server normally creates one application and
exports it:

```js
// src/server/app.js
import { Application } from '@ditojs/app'
import config from '../../config/index.js'
import * as services from './services/index.js'

const app = new Application({ config, services })

export default app
```

Besides the [configuration](configuration.md), [services](services.md) and
[adapters](#the-adapter), the constructor takes `events`, and `basePath`, the
folder that relative paths start from, e.g. of `migrations/`, `seeds/` and
disk storages. The
[`Application` API](../../api/server/application.md#constructor) lists all
options. Storages aren't an option: the application creates them from
`config.storages`.

## The adapter

The adapter creates the Knex instance from the `knex` configuration, and adds
the [models](models.md). Pass it to `new Application({ adapters })` under a key
of your choice (for example `main`, or `{ main, legacy }` when running multiple
adapters) so that `app.adapters` holds it for the application lifecycle and the
[command line tool](index.md#command-line-tool):

```js
// src/server/app.js
import { Application } from '@ditojs/app'
import { createObjectionAdapter } from '@ditojs/objection'
import config from '../../config/index.js'
import * as models from './models/index.js'
import * as services from './services/index.js'

export const adapter = createObjectionAdapter({ knex: config.knex, models })

const app = new Application({
  config,
  services,
  adapters: { main: adapter }
})

export default app
```

For typed access to `app.adapters` in TypeScript, augment `ApplicationAdapters`
in `@ditojs/app` (the same way as `ApplicationServices` and
`ApplicationStorages`).

The adapter also takes the formats of the models, the cleanup of expired
records and assets, and what it logs. The
[`Adapter` API](../../api/server/adapter.md) lists all options and methods.

## Lifecycle

Creating the adapter sets up Knex and adds the models. Creating the application
sets up the logger, adds the storages and services, and attaches the adapters.
Nothing is initialized yet, and nothing connects to the database.

`await app.start()` then:

1. Calls `app.setup()`, which initializes the storages, the services, and the
   adapters (initializing their models), and then emits `'after:setup'`.
2. Emits `'before:start'`, which also starts the services.
3. Emits `'after:start'`, when the adapters start the timers that delete
   expired records, see
   [`deleteExpiredRecords()`](../../api/server/adapter.md#deleteexpiredrecords).

`await app.stop()` emits `'before:stop'`, when the adapter stops the timer, and
then `'after:stop'`, which also stops the services. `stop(timeout)` rejects
when stopping takes longer than `timeout` milliseconds.

A server passes the application to `serve()` of `@ditojs/server/node` as one
of its `services`, which starts it before the server listens, and stops it
once the server has closed:

```js
// src/server/index.js
import { serve } from '@ditojs/server/node'
import app from './app.js'

await serve(hono, { port: 8080, services: [app] })
```

[A first application](index.md#a-first-application) shows the whole file.

`await app.execute()` calls `start()`, and on failure logs the error and exits
the process. Use it for processes that run the application without a server,
e.g. one that only runs its services.

Scripts that need the models, e.g. imports or reports, call
`await app.setup()` instead of `start()`, and destroy the Knex instance when
they are done:

```js
import app, { adapter } from '../src/server/app.js'

await app.setup()
const Book = adapter.getModel('Book')
console.log(await Book.count())
await adapter.knex.destroy()
```

## Events

The application is an asynchronous event emitter: `await app.emit()` waits for
all listeners, which may be async. Besides the five lifecycle events above, it
emits `'error'` with the errors of background work, e.g. failed file removals.
The [API reference](../../api/server/application.md#events) lists the events.

Listen through the `events` option, where comma-separated names share one
listener, or through `app.on()`:

```js
const app = new Application({
  config,
  events: {
    'after:start'() {
      this.logger.info('The bookshop is open')
    },
    'before:stop, after:stop'() {
      // One listener for both events
    }
  }
})

app.on('error', error => {
  reportToErrorTracker(error)
})
```

## Middleware

The application has no middleware. Requests go through the Hono app that
`createHono()` returns and the APIs routed in it, see
[Controllers](controllers.md#middleware).

## Accessing the application

Every model has the application as `Model.app` and `model.$app`, and its
adapter as `Model.adapter`, every service has the application as `this.app`.
Controllers import them, or receive them where they are defined.

- `app.getService(name)` and `app.getStorage(name)` return what was
  registered, or `null`, and `app.services`, `app.storages` and `app.adapters`
  hold all of them. Each adapter does the same for models, with
  `adapter.getModel(name)` and `adapter.models`, and holds the Knex instance as
  `adapter.knex`.
- `app.logger` is a [Pino](https://getpino.io/) logger.
- `app.requestLocals` holds the `transaction` of the current request while a
  [transacted](controllers.md#transactions) action of an API with the
  adapter runs. Code deep inside a service can use the
  request's transaction without passing it around:

  ```js
  const { transaction } = this.app.requestLocals
  await Book.query(transaction).patch({ isAvailable: false }).findById(id)
  ```

Code that isn't part of a model or service, like a plain function that sends
an email, gets the application from `useApp()`. Call it inside the function,
as the application doesn't exist yet while the modules are loaded:

```js
import { useApp } from '@ditojs/app'

export async function sendInvoice(invoice) {
  const app = useApp()
  await app.getService('mailer').send(invoice)
}
```

`useApp()` throws if no application was created, or multiple were, as then it
can't know which one is meant.

## Extending the application

The application can be subclassed to change how it handles errors, logs or
sets up its parts. Methods meant to be overridden are marked as hooks in the
[API reference](../../api/server/application.md), e.g. `logError()`:

```js
import { Application } from '@ditojs/app'

class BookshopApplication extends Application {
  logError(error) {
    reportToErrorTracker(error)
    super.logError(error)
  }
}

const app = new BookshopApplication({ config })
```
