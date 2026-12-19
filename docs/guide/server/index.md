# Dito.js Server

Dito.js Server builds a REST API out of declarations. You describe your data as
model classes, and controllers turn them into routes. The models check the data
that comes in and save it to the database.

The server consists of five packages:

| Package             | What it is for                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ditojs/app`       | The application with its configuration, storages and services.                                                                                                               |
| `@ditojs/server`    | Controllers and actions, the API that routes them, and the HTTP server.                                                                                                      |
| `@ditojs/objection` | The models with their queries and validation, their controllers, uploads to the storages, the adapter that runs the actions of an API on the models, and the `dito` command. |
| `@ditojs/auth`      | Users who log in, and their sessions.                                                                                                                                        |
| `@ditojs/schema`    | The keywords of the schemas of model properties, and their conversion to Zod schemas, which `@ditojs/objection` uses.                                                        |

They build on these libraries:

- [Hono](https://hono.dev/) handles HTTP. `createHono()` returns a Hono app,
  so any Hono middleware works with it.
- [Objection.js](https://vincit.github.io/objection.js/) is the ORM, and
  [Knex.js](https://knexjs.org/) builds its SQL queries. Dito.js models are
  Objection.js models, with declarative definitions on top.
- [Zod](https://zod.dev/) validates the data, with schemas that Dito.js
  generates from the model definitions.

A small bookshop server looks like this:

```js
import { Application } from '@ditojs/app'
import { Model } from '@ditojs/objection'
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import {
  createObjectionAdapter,
  defineModelController
} from '@ditojs/objection'

class Book extends Model {
  static properties = {
    title: { type: 'string', required: true },
    price: { type: 'number', minimum: 0 }
  }
}

const app = new Application()
const adapter = createObjectionAdapter(app, {
  knex: { client: 'postgresql', connection: { database: 'bookshop' } },
  models: { Book }
})

const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: true,
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true,
    'delete :id': true
  }
})

const hono = createHono()
hono.route(
  '/api',
  createApi({ controllers: [books], adapter })
)

await serve(hono, { port: 8080, services: [app] })
```

This serves `GET` and `POST /api/books` and `GET`, `PATCH` and
`DELETE /api/books/:id`, and validates every book before it reaches the
database.

## Guide

- [Configuration](configuration.md): the configuration object.
- [Application](application.md): creating, starting and extending the
  application.
- [Models](models.md): properties, mixins, methods and hooks.
- [Relations](relations.md): how models relate to each other.
- [Queries](queries.md): reading and writing data, shapes and filters.
- [Controllers](controllers.md): routes, actions, authorization and
  middleware.
- [Users](users.md): users, sessions and logging in.
- [Validation](validation.md): validating data and custom formats.
- [Errors](errors.md): errors and how they are sent to clients.
- [Storages and assets](storages.md): file uploads and storage.
- [Services](services.md): app-wide functionality with a lifecycle.
- [Database](database.md): migrations and seeds.

The [API reference](../../api/server/index.md) lists every class, method and
option. To build an admin interface for the API, see the
[admin guide](../admin/index.md). Upgrading from Dito.js 3.x is described in
[Upgrading to Dito.js 4.x](../../upgrading-to-4.x.md), from 4.x in
[Upgrading to Dito.js 5.x](../../upgrading-to-5.x.md), from 5.x in
[Upgrading to Dito.js 6.x](../../upgrading-to-6.x.md), from 6.x in
[Upgrading to Dito.js 7.x](../../upgrading-to-7.x.md), from 7.x in
[Upgrading to Dito.js 8.x](../../upgrading-to-8.x.md).

## Installation

Dito.js Server needs Node.js 24 or newer. It is published as an ES module
only, so your project needs `"type": "module"` in its `package.json`, or `.mjs`
files.

Install the four packages with their peer dependencies, Hono with its server
for Node.js, Zod, Knex.js and Objection.js, and the database driver that Knex
uses for your database:

```sh
pnpm add @ditojs/app @ditojs/server @ditojs/objection @ditojs/auth \
  hono @hono/node-server zod knex objection pg
```

Knex supports PostgreSQL (`pg`), MySQL (`mysql2`), SQLite (`sqlite3` or
`better-sqlite3`) and others, see
[the Knex installation guide](https://knexjs.org/guide/#node-js). Dito.js is
developed against PostgreSQL; a few features are PostgreSQL only, e.g.
`knex.typeParsers` in the [options of the adapter](../../api/server/adapter.md#options).

Storing files in S3 needs
[optional peer dependencies](../../api/server/storage.md).

The admin interface is a package of its own, `@ditojs/admin`. Installing and
serving it is described in the [admin guide](../admin/index.md#server-setup).

`@ditojs/app`, `@ditojs/objection` and `@ditojs/auth` have a single entry
point each. `@ditojs/server` has a second one, `@ditojs/server/node`, with the
parts that need Node.js:

```js
import { Application } from '@ditojs/app'
import { Model } from '@ditojs/objection'
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
```

## Project layout

Dito.js doesn't require a layout, but `db:seed` and `db:create_migration`
look for the `seeds` and `migrations` folders in the application's
`basePath`, which is the current working directory by default. A typical
project looks like this:

```text
config/
  index.js          the configuration
src/
  server/
    app.js          creates and exports the application
    adapter.js      creates and exports the adapter of the models
    index.js        serves the API
    models/
      index.js      exports all models
    controllers/
      index.js      exports all controllers
    services/
      index.js      exports all services
  admin/            the admin views, see the admin guide
migrations/         database migrations
seeds/              database seeds
```

The `index.js` files re-export what their folder defines, so the application
and the API can receive all of it at once:

```js
// src/server/models/index.js
export * from './Author.js'
export * from './Book.js'
export * from './Chapter.js'
```

## A first application

The configuration is a plain object. Read secrets and environment-specific
values from environment variables:

```js
// config/index.js
const { env } = process

export default {
  env: env.NODE_ENV || 'development',
  app: {
    keys: [env.APP_KEY]
  },
  knex: {
    client: 'postgresql',
    connection: { database: 'bookshop' },
    normalizeDbNames: true
  }
}
```

The application receives the configuration, and the adapter receives the
`knex` configuration and the models:

```js
// src/server/app.js
import { Application } from '@ditojs/app'
import config from '../../config/index.js'

const app = new Application({ config })

export default app
```

```js
// src/server/adapter.js
import { createObjectionAdapter } from '@ditojs/objection'
import app from './app.js'
import config from '../../config/index.js'
import * as models from './models/index.js'

const adapter = createObjectionAdapter(app, { knex: config.knex, models })

export default adapter
```

Controllers are plain objects. `defineModelController()` defines the
controller of a model, with the actions that it lists:

```js
// src/server/controllers/books.js
import { defineModelController } from '@ditojs/objection'
import { Book } from '../models/index.js'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: true,
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true,
    'delete :id': true
  }
})
```

A separate file serves them, so that the command line tool can import the
adapter without starting a server. `createApi()` turns the controllers
into a Hono app, which `createHono()` routes at `/api`, and the adapter gives
the actions the database of the application. `serve()` starts the application
as one of its `services` before the server listens, and stops it once the
server has closed:

```js
// src/server/index.js
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import app from './app.js'
import adapter from './adapter.js'
import * as controllers from './controllers/index.js'

const hono = createHono()
hono.route('/api', createApi({ controllers, adapter }))

await serve(hono, {
  host: process.env.HOST || '0.0.0.0',
  port: process.env.PORT || 8080,
  services: [app]
})
```

Start it with `node src/server/index.js`. [Application](application.md)
describes the lifecycle, and [Controllers](controllers.md) the controllers,
the API and the server.

## Command line tool

`@ditojs/objection` installs a `dito` command. Its first argument is the
command, its second the file to import: the migration commands import the
configuration, the others the adapter. Add them to the scripts of your
`package.json`:

```json
{
  "scripts": {
    "start": "node src/server/index.js",
    "console": "dito console src/server/adapter.js",
    "db:migrate": "dito db:migrate config/index.js",
    "db:rollback": "dito db:rollback config/index.js",
    "db:reset": "dito db:reset config/index.js",
    "db:unlock": "dito db:unlock config/index.js",
    "db:seed": "dito db:seed src/server/adapter.js",
    "db:create_migration": "dito db:create_migration src/server/adapter.js",
    "db:list_asset_config": "dito db:list_asset_config src/server/adapter.js",
    "db:recount_assets": "dito db:recount_assets src/server/adapter.js",
    "db:find_orphaned_files": "dito db:find_orphaned_files src/server/adapter.js",
    "db:delete_expired_records": "dito db:delete_expired_records src/server/adapter.js"
  }
}
```

Further arguments follow the script name, e.g.
`pnpm db:create_migration create_books Author Book`. The
[CLI reference](../../api/server/adapter.md#cli) describes each command;
[Database](database.md) shows how to use them.

`pnpm console` starts the application and a REPL with `app`, `adapter` and all
models as globals, and awaits promises. It is useful to try out queries:

```text
dito > Book.where('price', '<', 10).withGraph('author')
```

## Logging in

The admin, and any action that checks
[authorization](controllers.md#authorization), needs users who log in.
[Users](users.md) shows how to set them up.
