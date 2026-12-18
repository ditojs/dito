# Configuration

The application receives its configuration as one plain object, the `config`
option of `new Application()`. The application reads the keys described here;
you can add your own keys for your app, and read them through `app.config`.

[`ApplicationConfig`](../../api/server/application.md#applicationconfig) in
the API reference lists every key with its type and default. This page
explains what the keys are for.

The database, the models, the sessions and credentials of users and the
cleanup of assets are options of the [adapter](application.md#the-adapter)
instead, which the app creates with `createObjectionAdapter(app, options)`, see
[`Adapter`](../../api/server/adapter.md#options).

## Example

```js
// config/index.js
const { env } = process

export default {
  env: env.NODE_ENV || 'development',

  log: {
    errors: { stack: true }
  },

  logger: {
    level: 'info'
  },

  app: {
    normalizePaths: true,
    keys: [env.APP_KEY]
  },

  // Not read by the application, but passed on by `adapter.js` to the adapter,
  // and read by the migration commands of the command line tool:
  knex: {
    client: 'postgresql',
    connection: {
      host: env.DB_HOST || 'localhost',
      database: 'bookshop',
      user: env.DB_USER,
      password: env.DB_PASSWORD
    },
    normalizeDbNames: true
  },

  storages: {
    covers: {
      type: 'disk',
      path: 'storage/covers',
      url: 'https://bookshop.example.com/covers/'
    },
    samplePages: {
      type: 'disk',
      path: 'storage/sample-pages',
      url: 'https://bookshop.example.com/sample-pages/'
    }
  },

  services: {
    mail: { from: 'orders@bookshop.example.com' }
  }
}
```

## Keys

- `env`: the environment, `'production'` or `'development'`. Dito.js doesn't
  read it: it is there for your app, e.g. to serve the admin from its sources
  in development.
- `log`: `log.errors` controls how errors are logged, see
  [Errors](errors.md#logging), and `log.silent` turns off the logging of the
  adapter. SQL, and the JSON schemas and relation mappings that Dito.js builds
  from the model definitions, are logged with the [`log` option of the
  adapter](../../api/server/adapter.md#log). See
  [`config.log`](../../api/server/application.md#configlog).
- `logger`: [Pino](https://getpino.io/) options for the application logger.
  Pretty printing is on by default; set `prettyPrint: false` to log JSON lines,
  e.g. in production.
- `app`: see [`config.app`](../../api/server/application.md#configapp). Most
  apps set:
  - `normalizePaths`: hyphenates the paths of relations and uploads, so that
    the relation `orderLines` is served at `/order-lines`. Without it, paths
    keep the case of the names. Controllers name their own `path`, see
    [Controllers](controllers.md#paths).
  - `keys`: the secret keys that sign uploaded files, see
    [Storages](storages.md#signatures). Dito.js removes them from
    `app.config`.
- `storages`: file storages by name, see [Storages and assets](storages.md).
- `services`: the configuration of each service by name, see
  [Services](services.md#configuration). Every service the application has
  needs an entry; `false` turns the service off.

## Environments

Dito.js has no configuration files per environment: the configuration is
whatever object your module exports. Build it from environment variables, or
merge a local file that isn't committed over shared defaults. Keep secrets,
such as `app.keys` and database passwords, out of the repository.
