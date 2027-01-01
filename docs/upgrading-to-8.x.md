# Upgrading to Dito.js 8.x

This guide describes how to upgrade an app from Dito.js 7.x to 8.x.
[`CHANGELOG.md`](../CHANGELOG.md) lists all changes.

8.0 replaces the Koa server with one built on [Hono](https://hono.dev).
`Application` keeps the configuration, services and storages, but serves no
requests: controllers are plain objects, and the app creates and starts its
server itself. The models move to `@ditojs/objection`, whose adapter has their
knex. Models validate with Zod instead of Ajv, see [Validation](#validation).
Models, queries and the admin's schemas keep their definitions, apart from
scopes, which become shapes and filters, the JSON Schema keywords of model
schemas, and `validate()` functions, see [Queries](#queries),
[Keywords](#keywords) and [Validation](#validation).

## Packages

`@ditojs/server` 7.x is split into `@ditojs/app` and `@ditojs/objection`, and
`@ditojs/server` 8.x is the new HTTP server. Install both and change the
imports first: unchanged imports of `Application`, `Model` and the others fail
in `@ditojs/server` as missing exports.

| Package                | 8.x                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ditojs/app`          | `Application`, `Storage`, `Service`, `ResponseError` and the errors of requests, storages and services                                                                  |
| `@ditojs/server`       | `createHono()`, `createApi()`, `defineController()`, `defineAction()`, `defineMixin()`, `HttpError`                                                                     |
| `@ditojs/server/node`  | `serve()`, `getClientAddress()`                                                                                                                                         |
| `@ditojs/objection`    | `Model`, `QueryBuilder`, the mixins, the errors of models and of the database, the `dito` CLI, `createObjectionAdapter()`, `defineModelController()`, `defineUploads()` |
| `@ditojs/auth`         | `createUsers()`, `useSession()`                                                                                                                                         |
| `@ditojs/admin/server` | `createAdmin()`                                                                                                                                                         |
| `@ditojs/admin/vite`   | `defineAdminViteConfig()`                                                                                                                                               |
| `@ditojs/schema`       | The keywords of model schemas, their types and `convertSchema()`, see [Validation](#validation)                                                                         |

The other exports of `@ditojs/server` 7.x moved:

| Moved to            | Exports of `@ditojs/server` 7.x                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@ditojs/app`       | `AssetFile`, `AssetError`, `AuthenticationError`, `AuthorizationError`, `NotFoundError`, `NotImplementedError`, `ValidationError`, the `Service` class |
| `@ditojs/objection` | `AssetModel`, `CredentialModel`, `SessionModel`, `TimestampedModel`, `UserModel`, `convertRelation()`, `convertRelations()`                            |

### Dependencies

| Package                                                  | 8.x                                                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@ditojs/app`, `@ditojs/objection`                       | Replace `@ditojs/server` 7.x                                                                   |
| `@ditojs/server`                                         | New, for the server                                                                            |
| `@ditojs/auth`                                           | New, and a peer of `@ditojs/objection`: install it also without users                          |
| `@ditojs/admin`                                          | No longer a dependency of the server package: install it in apps with an admin                 |
| `hono`                                                   | New peer of `@ditojs/server`, `/objection` and `/auth`, and of `@ditojs/admin/server`          |
| `zod`                                                    | New peer of `@ditojs/server`, `/objection`, `/auth` and `/schema`                              |
| `@hono/node-server`                                      | New optional peer of `@ditojs/server` and `@ditojs/admin`, for `serve()` and `createAdmin()`   |
| `knex`, `objection`                                      | Peers of `@ditojs/objection`                                                                   |
| `vite`, `@vitejs/plugin-vue`                             | Peers of `@ditojs/admin` instead of the server, to build the admin and to serve it with `vite` |
| `autoprefixer`                                           | New peer of `@ditojs/admin`, along with `vite`                                                 |
| `@simplewebauthn/server`, `aaguids`, `otpauth`           | No longer peers: `@ditojs/auth` depends on them                                                |
| `@ditojs/build`                                          | No longer a peer                                                                               |
| `@ditojs/router`                                         | No longer released, as the server routes with Hono: apps that use it stay on 7.x               |
| `koa` and its middleware, e.g. `koa-mount`, `koa-static` | No longer used: remove them, unless the app uses them itself                                   |

## Starting the server

`Application` no longer extends Koa, and no longer holds the models. The app
creates the adapter of its models, sets itself up, creates the Hono app, routes
its APIs and the admin in it, and serves it:

```js
// 7.x
const app = new Application({ config, models, controllers, services })
await app.execute()
```

```js
// 8.x
import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import { createObjectionAdapter } from '@ditojs/objection'

const app = new Application({ config, services })
const adapter = createObjectionAdapter(app, { knex: config.knex, models })
await app.setup()

const hono = createHono()
hono.route(
  '/api',
  createApi({
    controllers,
    adapter,
    onError: ({ error }) => app.logError(error)
  })
)
await serve(hono, { host: '0.0.0.0', port: 8080, services: [app] })
```

| 7.x                                                 | 8.x                                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `new Application({ controllers })`                  | `createApi({ controllers })`, routed with `hono.route()`                                 |
| Namespaces, e.g. `controllers: { api: { Books } }`  | The path of `hono.route('/api', …)`, one `createApi()` per namespace                     |
| `config.server`                                     | `host` and `port` of `serve()`                                                           |
| `app.start()`, `app.stop()`                         | `serve()` and its `close()`. `start()` and `stop()` only start and stop the services     |
| `app.execute()`                                     | `serve()`, which also stops on `SIGINT` and `SIGTERM`. `execute()` only starts the app   |
| `app.listen()`, `app.callback()`, `app.server`      | `serve()` and its `server`, or `hono.fetch` in a server of your own                      |
| `new Application({ middleware })`, `app.use()`      | `hono.use()`, or `middleware` of `createHono()`, controllers and actions                 |
| `koa-mount` with `koa-static`                       | `hono.use()` with `serveStatic()` of `@hono/node-server/serve-static`                    |
| `app.addRoute()`, `app.router`                      | Routes of Hono, e.g. `hono.get()`                                                        |
| `app.controllers`, `getController()` and the others | Removed                                                                                  |
| The `'error'` event of failed requests              | `onError` of `createApi()` and `createHono()`, for errors with a status of 500 and above |
| `app.logError(error, ctx)`                          | `app.logError(error)`                                                                    |

`serve()` starts the `services` before it listens and stops them after it has
closed, so `services: [app]` runs `app.start()` and `app.stop()`.

`createObjectionAdapter()` creates the knex and registers the models, once per
application. `app.setup()` sets up its models, and `app.start()` and
`app.stop()` run its cleanup of expired records:

| 7.x                                                                      | 8.x                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `new Application({ models })`, `config.knex`                             | `createObjectionAdapter(app, { models, knex })`                 |
| `config.assets`, `config.app.deleteExpiredRecordsEvery`                  | `assets` and `deleteExpiredRecordsEvery` of the adapter         |
| `config.log.sql`, `.schema`, `.relations`, `.errors.sql`, `.errors.json` | `log` of the adapter, with the same keys                        |
| `app.knex`, `app.models`, `app.getModel()`                               | `adapter.knex`, `adapter.models` and the others                 |
| `app.createAssets()`, `app.releaseUnusedAssets()`                        | `adapter.createAssets()`, `adapter.releaseUnusedAssets()`       |
| `app.deleteExpiredRecords()`, `app.findOrphanedFiles()`                  | `adapter.deleteExpiredRecords()`, `adapter.findOrphanedFiles()` |
| `Application<Models>`, `useApp<Models>()`                                | `createObjectionAdapter<Models>()`                              |
| `dito <command> <path of the module that exports the app>`               | The same, with a module that exports the adapter as its default |

`recountAssets()`, `getAssetReferences()`, `getAssetConfig()`,
`createDatabaseError()`, `normalizeIdentifier()` and `denormalizeIdentifier()`
of `app` are methods of the adapter, too.

Models read their adapter from `Model.adapter`, next to `Model.app`, and
`Model.configure()` takes the adapter instead of the app. The `dito console`
has `adapter` next to `app`.

### Middleware and configuration

`createHono()` takes over the middleware that `config.app` set up:

| 7.x                                            | 8.x                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------- |
| `app.helmet`                                   | `secureHeaders` of `createHono()`, on by default                     |
| `app.cors`, on by default                      | `cors`, off by default                                               |
| `app.etag`, on by default                      | `etag`, off by default                                               |
| `app.bodyParser`                               | `bodyLimit`, 1 MB by default                                         |
| `app.proxy`                                    | `proxy`, the number of trusted proxies                               |
| `ctx.ip`                                       | `getClientAddress(context)` of `@ditojs/server/node`                 |
| `app.compress`, `app.responseTime`             | Removed: add Hono's `compress()` or `timing()` with `hono.use()`     |
| `log.requests`                                 | `logger` of `createHono()`: `createHono({ logger: app.logger })`     |
| `log.routes`                                   | Removed                                                              |
| `app.keys` for cookies and password resets     | `secrets` of `createUsers()`. `app.keys` still sign uploaded files   |
| `app.session`, the options of koa-session      | `session` of `createUsers()`: `expiresAfter` and `cookieName`        |
| `app.name`, `app.authentication.passwordReset` | `name` and `passwordReset` of `createUsers()`                        |
| `app.authentication.reconfirmAccessAfter`      | `reconfirmAfter` of `createUsers()`                                  |
| `app.normalizePaths`, `app.normalizePath()`    | `normalizePaths` of `createApi()`, default `true` (`false` opts out) |
| `config.admin`                                 | The options of [`createAdmin()`](#admin)                             |

Of `config.app`, only `keys` remains.
`session.modelClass` is `session.model` of `createUsers()`. Instead of
`authentication.credentials.modelClass`, the users find the adapter's model
with `CredentialMixin`, and `credentials: true` of `createUsers()` stores
their credentials.

- `logger` logs the requests of API actions and those that answer 400 or
  above, where `log.requests` logged all requests, and each response has an
  `X-Request-Id` header, see [Serving](guide/server/controllers.md#serving).
- `app.logger` is no longer the request's logger by itself: models and
  services log without the id of the request and its user unless the app runs
  each request with `app.requestStorage`, see
  [Serving](guide/server/controllers.md#serving).
- `secureHeaders` sends the defaults of Hono: no `Content-Security-Policy`,
  and HSTS for 180 days, where helmet sent `default-src 'self'` and a year.
  Apps that serve HTML set `contentSecurityPolicy` themselves.
- `cors` with `credentials: true` needs an `origin`, and `createHono()` throws
  without one: 7.x allowed the origin of any request.
- `cors` takes the options of Hono's
  [`cors()`](https://hono.dev/docs/middleware/builtin/cors), not those of
  `@koa/cors`: `allowMethods`, `allowHeaders` and `exposeHeaders` are arrays
  instead of comma-separated strings, an `origin` function receives
  `(origin, context)` instead of `ctx`, `credentials` is a boolean, and
  `keepHeadersOnError`, `privateNetworkAccess` and `secureContext` are gone.
- A method that a path doesn't route answers 404, where 7.x answered 405 with
  an `Allow` header.
- `csrf` is new and on by default, for requests with an `Origin` header:
  admins on another origin than the API set its `origin` option.

## Controllers

The controller classes `Controller`, `ModelController`, `CollectionController`
and `RelationController` are gone. A controller is a plain object with one
`actions` map, defined with `defineController()`, or with
`defineModelController()` for the routes of a model, see
[Controllers](guide/server/controllers.md) and their
[API](api/server/controllers.md).

```js
// 7.x
export class Books extends ModelController {
  modelClass = Book
  graph = true
  scope = 'published'
  authorize = 'editor'

  collection = {
    allow: ['get', 'post'],
    'get in-stock'(ctx) {
      return this.query().withScope('inStock').limit(10)
    }
  }

  member = {
    allow: ['get', 'patch'],
    authorize: { get: true },
    async patch(ctx, modify) {
      const book = await super.patch(ctx, modify)
      await Change.query(ctx.transaction).insert({ bookId: book.id })
      return book
    }
  }
}
```

```js
// 8.x
export const books = defineModelController({
  model: Book,
  path: 'books',
  graph: true,
  find: { where: { published: true } },
  authorize: 'editor',
  actions: {
    'get': true,
    'post': true,
    'get in-stock': ({ createQuery }) =>
      createQuery().find({ where: { stock: { gt: 0 } } }).limit(10),
    'get :id': { authorize: true },
    'patch :id': async ({ database, next }) => {
      const book = await next()
      await Change.query(database).insert({ bookId: book.id })
      return book
    }
  }
})
```

| 7.x                                                   | 8.x                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `class Books extends Controller`                      | `defineController({ path: 'books', actions })`                                                   |
| `class Books extends ModelController`                 | `defineModelController({ model: Book, path: 'books', actions })`                                 |
| `modelClass`, also looked up by the class name        | `model`, required                                                                                |
| `path`, by default the class name                     | `path`, required, see [Paths](guide/server/controllers.md#paths)                                 |
| `actions`, `collection`                               | `actions` with the same keys: `'get'`, `'post'`, `'get in-stock'`                                |
| `member`                                              | `actions` with keys that start with `:id`: `'get :id'`, `'patch :id'`, `'post :id/publish'`      |
| `allow: ['get', 'post']`                              | `'get': true, 'post': true`                                                                      |
| `allow: ['*']`, an inherited action set to `false`    | Removed: list each action                                                                        |
| The path `.`, the `path` option of actions            | The key of the action                                                                            |
| `scope`                                               | `find: { where: { published: true } }`, for all actions of the controller                        |
| `scope` of an action                                  | `defineListAction(find)`, `fetchRecords(find)` and `fetchRecord(find)`, within `where` of `find` |
| `allowScope`, `allowParam`                            | Removed: requests take `filter`, `order` and `range`                                             |
| `allowFilter`                                         | `filters`, see [Filters](guide/server/controllers.md#filters)                                    |
| `graph`, `delta`, `transacted`                        | The same settings                                                                                |
| `relations: { books: { relation, member } }`          | `relations: { books: { actions } }`, see [Relations](guide/server/controllers.md#relations)      |
| `assets`                                              | `uploads` on model controllers, or `mixins: [defineUploads()]`, see [Uploads](#uploads)          |
| `static hooks`, `before` and `after` of actions       | Handlers that call `next()`, or `middleware`                                                     |
| A shared base class                                   | `defineMixin()` and `mixins`                                                                     |
| `super.patch(ctx, modify)`                            | `next()`, with `find` of the controller in place of `modify`                                     |
| `this.query()`                                        | `createQuery()` of the context, with the `find` of the controller                                |
| `this.app`, `this.controller`, `this.logger`          | The app of the module, e.g. `useApp()`                                                           |
| `getMember()`, `from: 'member'`                       | `fetchRecord()` of the context                                                                   |
| `execute()`, `executeAndFetch()` and the others       | Removed: query the model with `database`                                                         |
| `configure()`, `setup()`, `initialize()`, `compose()` | Removed                                                                                          |

### Actions

| 7.x                                                  | 8.x                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| `handler(ctx, ...args)`                              | `handler({ query, data, params, user, database, action, next })`          |
| `parameters`, as JSON schemas                        | `query` and `data` of `defineAction()`, as [Zod](https://zod.dev) schemas |
| `parameters` with `from: 'path'`                     | `params`, as strings                                                      |
| `parameters` with the name of a model as `type`      | Removed: create the model in the handler, e.g. `Book.fromJson(data)`      |
| `response`, `options`                                | Removed                                                                   |
| Own options of actions, read from `ctx.action`       | `middleware` of the action                                                |
| `authorize`, `transacted`, `delta`                   | The same settings                                                         |
| `scope`                                              | Removed: see `find` of the controller                                     |
| The methods `head`, `options`, `trace` and `connect` | Removed: `HEAD` requests get the response of `get` without its body       |

```js
// 7.x
'get search': {
  parameters: {
    text: { type: 'string', required: true },
    limit: { type: 'integer', default: 20 }
  },
  handler(ctx, { text, limit }) {
    return Book.query().applyFilter('search', text).limit(limit)
  }
}
```

```js
// 8.x
'get search': defineAction({
  query: z.object({ text: z.string(), limit: z.number().int().default(20) }),
  handler: ({ createQuery, query: { text, limit } }) =>
    createQuery().where('title', 'ilike', `%${text}%`).limit(limit)
})
```

### Context

Handlers get one object instead of Koa's `ctx`: their context, which is
[Hono's context](https://hono.dev/docs/api/context) with Dito.js' values as
its members. Functions that take Hono's context take it as it is. Hono
middleware reads the same values from `c.var`.

| 7.x                                      | 8.x                                                 |
| ---------------------------------------- | --------------------------------------------------- |
| `ctx.query`, `ctx.filteredQuery`         | `query`                                             |
| `ctx.request.body`                       | `data`                                              |
| `ctx.params`                             | `params`                                            |
| `ctx.memberId`                           | `id`, and `parentId` in relations                   |
| `ctx.state.user`                         | `user`                                              |
| `ctx.transaction`                        | `database`: the knex of the app, or the transaction |
| `ctx.action`                             | `action`, the key of the action                     |
| `ctx.session`                            | `session.value`, or `useSession().value`            |
| `ctx.login(user)`, `ctx.logout()`        | `users.login(user)`, `useSession().logout()`        |
| `ctx.isAuthenticated()`                  | `!!user`                                            |
| `ctx.set()`, `ctx.status = 201`          | `header()`, `status(201)`                           |
| `ctx.get()`, `ctx.url`, `ctx.cookies`    | `req.header()`, `req.url`, Hono's cookie helpers    |
| `ctx.body = stream`, `ctx.attachment()`  | `return sendFile(context, stream, { filename })`    |
| `ctx.redirect(url)`                      | `return redirect(url)`                              |
| `ctx.logger`                             | `logger`, with `logger` of `createHono()`           |
| `ctx.app`, `ctx.controller`, `ctx.route` | Removed                                             |

Handlers return data, which is sent as JSON, or a `Response`. Returning nothing
answers 204, and returning `null` answers 200 with `null`.

### Authorization

See [Authorization](guide/server/controllers.md#authorization).

| 7.x                                           | 8.x                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| No `authorize`: open to everyone              | `createApi()` throws: every action needs `authorize`, e.g. `true`                |
| `authorize: { get: true, patch: 'admin' }`    | `authorize` of each action: `'patch :id': { authorize: 'admin' }`                |
| `'$self'`, `'$owner'`                         | A function, with `fetchRecord()` in model controllers, also in a list with roles |
| `authorize(ctx, member)`, returning any value | `authorize({ user, params, database, req })`, returning `true` to let in         |
| Roles through `user.$hasRole(role)`           | Roles through `user.roles`                                                       |

```js
// 7.x
member = {
  allow: ['patch'],
  authorize: ['admin', '$owner']
}
```

```js
// 8.x
'patch :id': {
  authorize: [
    'admin',
    async ({ user, fetchRecord }) =>
      !!user && (await fetchRecord()).userId === user.id
  ]
}
```

### Behaviour changes

- Writes run in a transaction by default, also without `graph`, uploads or a
  version, and reads with `transacted: true`. Queries only take part with
  `database`: `Book.query(database)`. See
  [Transactions](guide/server/controllers.md#transactions).
- Model controllers have default handlers for `'get'`, `'post'`, `'get :id'`,
  `'patch :id'` and `'delete :id'` only. The `put` actions, and `patch` and
  `delete` of the collection, need handlers of the app.
- `'post'` takes one record: arrays answer 400.
- Lists take three query parameters: `filter`, `order` and `range`. The
  `scope`, `limit` and `offset` parameters answer 400, and so do unknown
  ones. A request for the first ten rows sends `range=0,9`, and gets
  `{ total, results }`.
- `range` only takes whole numbers from 0: other values answer 400, where
  they answered 500 or were read as 0.
- `'get :id'` and `'delete :id'` read no query parameters.
- `'post'` and `'patch :id'` leave out the hidden properties in the body,
  also in the related records of graphs: `hidden` keeps a property from
  clients in both directions. They also leave out the version property, which
  the saves set themselves, and `'patch :id'` the id, where a changed one
  answered 404. Handlers of the app write such properties themselves.
- `'post'` and `'patch :id'` answer 404 and roll back when the saved record is
  outside `where` of `find`.
- Updates and patches of models with `TimestampedMixin` leave out a passed
  `createdAt`. Code that has to set it writes it with knex.
- Requests can't ask for scopes, and `allowScope` is removed. A scope that
  the admin's `scopes` buttons sent becomes a filter of the controller, which
  the button sets with `filter`:
  `published: { label: 'Published', filter: { published: true } }`. Buttons
  without `filter` send nothing and list all records. A scope that options
  sent, such as `query: { scope: 'options' }`, becomes a list of its own:
  `'get options': defineListAction({ properties: { id: true, name: true } })`,
  see [List actions](guide/server/controllers.md#list-actions).
- Requests only use the filters that a controller declares in `filters`,
  where all filters of the model were allowed, and `allowFilter` is removed.
  Declare the filters of the admin's filter panels on each controller, see
  [Filters](guide/server/controllers.md#filters):
  `filters: { title: defineTextFilter() }`.
- Models have no `filters`, and `applyFilter()`, `allowFilter()`,
  `QueryFilters` and the `filter` parameter of `find()` are removed. A
  condition that the code of the server shares becomes a function of the
  app that takes the query, or a shape. The
  `equals` filter type goes with them: a controller filter with a schema
  alone compares the property of its name.
- `app.compileParametersValidator()` and the type `ParameterSchema`,
  which validated the parameters of model filters, are removed.
- The `text` filter type matches `%` and `_` in the text literally, where
  they were wildcards.
- Lists answer at most 1000 rows, and 400 for longer lists without a
  `range`. Lists that have more rows paginate, or set `maxRows` on their
  controller or list action: a higher number, or `Infinity`.
- The `scope` and `modify` settings of controllers and actions are replaced
  by `find` of the controller, which says as data what all its actions find
  and load, see [Finding records](guide/server/controllers.md#finding-records):
  the default handlers, `createQuery()`, `fetchRecords()` and `fetchRecord()`,
  but not the queries that handlers create from the model. Actions can't
  replace its `where`, only narrow it down with a `find` of their own, which
  is otherwise used as it is. So restrictions of a controller belong in
  `where` or `authorize`, not in `query`.
  The scopes that a controller applied become its shape: their selects
  `properties`, their relations `with`, their conditions `where`, and the rest a
  `query` function.
- Record actions of a controller with `find` respond with 404 for the
  records that it leaves out, and also
  `'delete :id'`, which deleted records regardless of the `scope` setting.
- `next()` takes no `modify` function.
- Relations of controllers set their own `find`.
- `relations` only routes to-many relations, and throws for relations that
  hold a single record. Their route parameters are `parentId` and `id`
  instead of `id` and `id1`.
- Controllers with `relations` read the relations of their model: define them
  after `app.setup()`.
- Functions of `authorize` run before the record is loaded, and get no
  member: they receive `id` (and `params.id`) and `fetchRecord()` to load the
  record when needed.

## Queries

Scopes and modifiers of models are gone, and so are the query parameters of
`find()`. `find(shape)` applies a shape, plain data, to any query, and models
name their shapes in `static shapes`: see
[Shapes](guide/server/queries.md#shapes), and the
[shape reference](api/server/controllers.md#shapes).

```js
// 7.x
class Book extends Model {
  static scopes = {
    published: query => query.where('isArchived', false)
  }
}

const books = await Book.query().withScope('published')
```

```js
// 8.x
class Book extends Model {
  static shapes = {
    published: { where: { isArchived: false } }
  }
}

const books = await Book.query().find('published')
```

| 7.x                                                                                           | 8.x                                                                            |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `static scopes = { published: query => … }`                                                   | `static shapes = { published: { where: { isArchived: false } } }`              |
| `withScope('x')`, `applyScope('x')`                                                           | `find('x')`                                                                    |
| A scope that is an object of parameters, `find({ order })`                                    | `find({ orderBy: { publishedAt: 'desc' } })`, and `limit()` and `offset()`     |
| The `default` scope, `ignoreScope()`, `clearWithScope()`, `allowScope()`, `clearAllowScope()` | Removed: queries only apply what they are given                                |
| A graph scope: `withScope('^x')`                                                              | A shape per relation in `with`, also by name: `find({ with: { books: 'x' } })` |
| `scope` of a relation                                                                         | The shape of the relation in `with`, or a `modify` function                    |
| A modifier in a relation expression: `withGraph('books(x)')`                                  | Nested `with`: `find({ with: { author: { with: { books: x } } } })`            |
| `modify` and `filter` of a relation as an object                                              | A function                                                                     |
| The modifier prefixes `^`, `!`, `~` and `*`                                                   | Removed                                                                        |
| `QueryParameters`, `QueryParameterOptions`, `QueryParameterOptionKey`, `allowParam`           | Removed: model controllers take `filter`, `order` and `range` of requests      |
| The scope `timestamped` of `TimestampedMixin`                                                 | `find({ properties: { createdAt: true, updatedAt: true } })`                   |
| `sessionScope` of `UserMixin`                                                                 | `find` of `createUsers()`                                                      |
| `getScope()`, `hasScope()`, `getModifiers()`                                                  | Removed, with `scopes` and `modifiers` of `Model.definition`                   |
| `ModelScope`, `ModelScopes`, `ModelModifier`, `ModelModifiers`                                | Removed                                                                        |

The `static modifiers` of Objection.js still work as in Objection.js, but
Dito.js doesn't merge them along the class chain any more, and neither does it
merge `static shapes`, as it did `static scopes`: a model that defines its own
`shapes` spreads `...super.shapes` to keep those of its parent, see
[`shapes`](api/server/model.md#static-shapes).

- A graph scope also applied to the nested relations of a graph, and added its
  columns there. A shape applies to its own query only: each nested `with`
  names its own `properties`.
- A `modify` function that orders breaks counting through the relation, e.g.
  `relatedQuery('books').count()`, on PostgreSQL, unless it leaves counts
  alone: `if (!query.has('count'))`.

## Users

`UsersController`, `PasskeyService` and `TotpService` are gone.
`createUsers()` of `@ditojs/auth` sets up the sessions of one user model, and
its `defineActions()` returns the login and security actions as a mixin, see
[Users](guide/server/users.md) and the [API](api/server/auth.md).

```js
// 7.x
export class Users extends UsersController {
  modelClass = User

  member = {
    allow: ['get', 'patch']
  }

  async sendPasswordReset(ctx, user, url) {
    await sendEmail(user.email, url)
  }
}
```

```js
// 8.x
const adapter = createObjectionAdapter(app, { knex: config.knex, models })
await app.setup()

const users = createUsers(User, {
  adapter,
  secrets: [process.env.APP_KEY],
  session: { model: Session, expiresAfter: '24h' },
  credentials: true,
  name: 'Example',
  passkeys: true,
  totp: { secret: process.env.TOTP_SECRET },
  passwordReset: {
    confirmUrl: 'https://example.com/admin/#password-reset={token}',
    send: ({ user, url }) => sendEmail(user.email, url)
  }
})

const usersController = defineModelController({
  model: User,
  path: 'users',
  mixins: [users.defineActions()],
  actions: {
    'get :id': { authorize: users.isSelf },
    'patch :id': {
      authorize: users.isSelf,
      // Users don't change their own roles:
      handler({ data, next }) {
        delete data.roles
        return next()
      }
    }
  }
})

hono.route(
  '/api',
  createApi({
    controllers: { usersController, ...controllers },
    adapter,
    users
  })
)
```

| 7.x                                                 | 8.x                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `class Users extends UsersController`               | A controller with `users.defineActions()` in its `mixins`                                              |
| Sessions through `config.app.session`               | `users` of `createApi()`, which loads the session and the user                                         |
| `collection.allow` with the names of the actions    | Removed: all actions of the enabled features are routed                                                |
| `UsersController.actionNames`                       | Removed                                                                                                |
| `PasskeyService`, `services.passkeys`               | `passkeys` of `createUsers()`, see [Passkeys](guide/server/users.md#passkeys)                          |
| `TotpService`, `services.totp.secret`               | `totp: { secret }` of `createUsers()`                                                                  |
| `sendPasswordReset(ctx, user, url)`                 | `passwordReset.send({ user, url })`, see [Password reset](guide/server/users.md#password-reset)        |
| `getPasswordResetTokenValues()`                     | Removed                                                                                                |
| `checkConfirmedAccess(ctx)`                         | `await session.checkConfirmedAccess()`, see [Confirmed access](guide/server/users.md#confirmed-access) |
| `isAuthenticated(ctx)`, `hasConfirmedAccess(ctx)`   | `user` of the context. `hasConfirmedAccess()` is removed                                               |
| `getAuthenticationFeatures()`                       | The action `'get capabilities'`                                                                        |
| `self` as the id of member routes                   | `users.defineActions()` in a model controller of the users                                             |
| The default `authorize: ['$self']` of member routes | `authorize: users.isSelf` on the record actions                                                        |
| `User.authenticate(ctx)`                            | `users.verifyLogin(username, password)`                                                                |
| `user.$isLoggedIn(ctx)`                             | `user.$is(context.user)`                                                                               |
| `user.$hasRole('admin')`                            | `user.roles?.includes('admin')`, or a method of the app's user model                                   |
| `user.$hasOwner(owner)`                             | `user.$is(owner)`                                                                                      |
| The events `before:login`, `after:login` of users   | `afterLogin` of `createUsers()`                                                                        |
| The events `before:logout`, `after:logout`          | Removed                                                                                                |

### Behaviour changes

- Sessions need a model: set `session.model` of `createUsers()`. Sessions
  stored in the cookie are gone, and so are the other options of koa-session.
- The session cookie is named after the user model, e.g. `user.sess`, and is
  signed differently, so the sessions of 7.x end: users log in again.
- Passkeys and TOTP need `credentials: true` of `createUsers()`, and a model
  with `CredentialMixin` among the adapter's models, whose table a migration
  creates, see [Users](guide/server/users.md). `app.setup()` finds this model,
  so `createUsers()` comes after it. Stored credentials stay valid with the
  same TOTP `secret`.
- `'post login'` and `'post password-reset'` read the username from `username`
  and the password from `password`, also for models with another
  `usernameProperty` or `passwordProperty`.
- The actions answer without `success` and `authenticated`:

  | Action                                                      | 7.x                                         | 8.x                              |
  | ----------------------------------------------------------- | ------------------------------------------- | -------------------------------- |
  | `'post login'`, `'post login-code'`, `'post passkey-login'` | `{ success, authenticated, user, error }`   | `{ user }`                       |
  | `'post login'` of users with TOTP                           | `{ success: false, codeRequired: true, … }` | `{ codeRequired: true }`         |
  | A failed login                                              | `{ success: false, error }`                 | `{ message, status }`            |
  | Too many wrong codes                                        | 400                                         | 429 with `Retry-After`           |
  | `'post logout'`                                             | `{ success, authenticated }`                | 204                              |
  | `'get session'`                                             | `{ authenticated, user }`                   | Removed: `'get self'`            |
  | `'get self'` without a login                                | `null`                                      | 204                              |
  | `'post confirm-access'`                                     | `{ success }`                               | 204, or `{ codeRequired: true }` |
  | `'post password'`, the password reset actions               | `{ success }`                               | 204                              |
  | `'delete passkeys/:id'`, `'delete totp'`                    | `{ success }`                               | 204                              |

- `'get self'` answers the user as `find` of `createUsers()` loads it, not
  through `'get :id'` of the controller: its `find` doesn't apply.
- `'get capabilities'` is new, and answers the enabled features:
  `hasPasskeys`, `hasTotp`, `hasPasswordChange` and `hasPasswordReset`.
- Sessions are saved also when the action fails, so that used challenges and
  codes stay used. 7.x saved those of transacted actions only on success.
- Passkeys accept only the origin of the request, where 7.x also accepted
  subdomains of the `domain`, unless `origins` lists others. `origins` is an
  array. Behind a proxy that ends TLS, the app needs the `proxy` option of
  `createHono()`, see [Passkeys](guide/server/users.md#passkeys).
- Failed password reset emails go to `onError` instead of the `'error'` event.
- New passwords need at least 8 characters. Existing passwords still log in,
  and `minLength` of the password property sets another length.
- User models that define `hash` again need `hidden: true` on it.

## Admin

`AdminController` and `config.admin` are gone. `createAdmin()` of
`@ditojs/admin/server` returns the admin as a Hono app, see the
[admin guide](guide/admin/index.md):

```js
// 7.x
export class Admin extends AdminController {
  authorize = ['editor', 'admin']
}
```

```js
// 8.x
import { createAdmin } from '@ditojs/admin/server'

const admin = createAdmin({
  base: '/admin',
  api: { url: '/api/' },
  users,
  authorize: ['editor', 'admin'],
  ...(config.env === 'development'
    ? { vite: './admin.vite.config.js' }
    : { dist: './dist/admin' })
})
hono.route(admin.base, admin)
await serve(hono, { port: 8080, services: [app, admin] })
```

```js
// admin.vite.config.js
import { defineAdminViteConfig } from '@ditojs/admin/vite'

export default defineAdminViteConfig({
  root: './src/admin',
  base: '/admin',
  build: { outDir: './dist/admin' }
})
```

| 7.x                                         | 8.x                                                   |
| ------------------------------------------- | ----------------------------------------------------- |
| The path of the controller                  | `base`, and `admin.base` for `hono.route()`           |
| `config.admin.root`                         | `root` of `defineAdminViteConfig()`                   |
| `config.admin.dist`                         | `dist`, and `build.outDir` of the Vite config         |
| `config.admin.mode`, `config.env`           | `vite` serves the sources, `dist` the build           |
| `config.admin.api`, `config.admin.settings` | `api`, `settings`                                     |
| `authorize`, open by default                | `authorize`, required, with `users` for roles         |
| `app.defineAdminViteConfig()`               | `defineAdminViteConfig()`, which doesn't load the app |
| `app.loadAdminViteConfig()`                 | `vite`: a Vite config, or the path of its file        |
| `getGlobalConfig()`                         | Removed: `api` and `settings` are sent as they are    |

- `api.users` is only the path of the users controller, `'users'` by default,
  instead of the root of the API: the admin requests the actions of
  `users.defineActions()` under it by their names, see
  [`users`](api/admin/admin.md#users). Set `users: ''` for a controller at
  the root, and remove the resources of `login`, `logout`, `session` and
  `self`.
- The admin loads the logged-in user from `users/self` and the authentication
  features from `users/capabilities`, instead of `api.users.session` and
  `authentication` of the `dito` object. `session.logout()` resolves to `true`
  whenever the request succeeds.
- In development, the HMR websocket listens on a port of its own again,
  `server.port` of the Vite config, by default a free one. Browsers connect to
  it directly, also behind a proxy.
- `api.normalizePaths` defaults to `true` (matching `createApi()`): pass
  `normalizePaths: false` in `api` to keep camelCase paths as written.
- Requests of views that `authorize` denies answer 403 for logged-in users,
  and 401 without a login. With `authorize`, only paths that start with
  `/views/` reach the views: variants like `/Views/` or `//views/` answer 404.
- Responses carry `Cache-Control` headers: `no-cache`, except for the hashed
  files of `assets/` and `views/`, which are cached for a year.
- The build of `defineAdminViteConfig()` fails unless the views are in a
  `views` folder of `root`, see the [admin guide](guide/admin/index.md).
- `context.sourceQuery` no longer holds `scope`: the filters of the selected
  scope are part of its `filter`.
- Only the response of a list's own `resource` can hold the list as
  `{ results, total }`, also as part of the whole data of its view. Lists in
  the data of forms and further lists of views have to be arrays.
- Times of day in `properties` of forms have `format: 'time'` instead of
  `format: 'iso-time'`, which no longer accepts a zone, as on the server.

## Uploads

`assets` of controllers and `Storage#getUploadHandler()` are gone. Model
controllers route their model's assets with `uploads`, and controllers without
a model use `defineUploads()` of `@ditojs/objection` in `mixins`, at the same
paths, see [Uploads](guide/server/storages.md#uploads):

| 7.x                                         | 8.x                                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `assets = true`                             | `uploads: true` on `defineModelController()`                                           |
| `assets = { cover: { storage: 'covers' } }` | `uploads: { cover: true }` (or `mixins: [defineUploads(adapter, { cover: { ... } })]`) |
| `assets.authorize`, also by data path       | `authorize` of each upload, by default the controller's                                |
| `assets.allow`, `transacted` of uploads     | Removed: uploads run without a transaction                                             |
| `storage.getUploadHandler()`                | Removed                                                                                |

- `readDimensions` and `readColorProfile` also read the attributes of files
  that writes import from `allowedImports`, copy from other storages, create in
  code or replace with new `data`, where only uploads had them. Files that
  claim attributes get the ones of their data instead. `storage.addFile()`
  takes the asset's config as a third argument for this.
- Uploads need the Node server of `@hono/node-server`, as `serve()` starts it.
- Uploads that aren't `multipart/form-data` answer 415.
- Uploads only take `maxSize` and `maxFiles` as limits, where they passed any
  option of multer on, such as `limits`. The `maxSize` of an asset also limits
  its uploads, and `maxFiles` the files of one request, by default 100: uploads
  over these limits answer 413, where they were stored.
- Uploads take files only: requests with other form fields answer 400.
- `readFile()`, `listKeys()` and `listFiles()` of a storage that doesn't
  implement them throw an `AssetError`, instead of resolving to `undefined`.
- `allowedImports` matches import URLs in their canonical form, so encoded
  `..` and `\` can't step outside a pattern. Hosts are lowercased, and a
  pattern of a bare origin needs its trailing slash: `'https://example.com/'`.
- Disk storages with `nestedFolders` reject keys that are shorter than 2
  characters or contain `/` or `\`.
- S3 uploads without a type from the client are examined for their type up to
  8 MB. Longer files without a detected type are stored as
  `application/octet-stream`.

## Validation

Models validate their data with Zod schemas that Dito.js generates from their
properties, instead of Ajv, see [Validation](guide/server/validation.md).

Invalid data throws the error of `createValidationError()` of
`@ditojs/server`, an `HttpError` with status 400, instead of a
`ValidationError`. Its `errors` hold Zod's issue code as `keyword`, without
`params`:

```js
// 7.x
{ "title": [{ "message": "is required", "keyword": "format", "params": { "format": "required" } }] }
// 8.x
{ "title": [{ "message": "is required", "keyword": "custom" }] }
```

- Missing properties with `required: true` are reported at their own path
  with `is required`, not at the object with
  `must have required property 'title'`.
- Some messages change, e.g. `must be between 1 and 10` of `range` is now
  `must be 1 or more` or `must be 10 or less`, `must match format "email"` is
  now `must be a valid email address`, and failed alternatives report
  `invalid_union` at the alternative's path instead of the errors inside it.
  [Model validation](api/server/validation.md#errors) lists the messages.
- `required: true` rejects `null` also for `nullable` values.
- Unknown keywords, formats and types throw when the adapter sets up the
  models, among them those of JSON Schema in [Keywords](#keywords).
- `jsonSchema` of models doesn't hold their relations, and has no `$id`.
- `$beforeValidate(jsonSchema, json, options)` can still change `json`, but a
  schema that it returns is ignored.
- The built-in formats are those of [Formats](api/server/validation.md#formats),
  where 7.x had all of `ajv-formats`. `time` takes no zone, and `date-time` is
  `datetime`. `iso-time` and `empty` are gone: use `time` and `maxLength: 0`.
  `format: 'password'` is `type: 'password'`, also in `properties` of forms in
  the admin.
- `decimals: '*'` is gone: leave `decimals` out.
- `validate()` isn't called for `null` of `nullable` properties, and at the
  root of a model it gets a plain copy of the data, not the model instance.
- `$validate()` and `fromJson()` take no Ajv options.
- `patch: true` only makes top-level properties optional: nested JSON objects
  are replaced as whole values and must include their required properties.

`validate()` functions receive `{ data, app, adapter, options }`, with
`patch`, `async` and `graph` in `options`. `validateAsync` is gone: `validate`
functions may be async. `parentData`, `rootData`, `instancePath`, `parentKey`,
`parentIndex`, `ctx` and `validator` are gone: rules that compare values go on
the value that contains them. An item check that read its list moves to the
list:

```js
// 7.x
items: {
  type: 'string',
  validate: ({ data, parentData, parentIndex }) =>
    parentData.indexOf(data) === parentIndex
}
// 8.x
type: 'array',
items: { type: 'string' },
validate: ({ data }) => new Set(data).size === data.length
```

To report an error at the item or property that it is about, as the check
did in its old place, return a list of errors with their `path`, see
[Custom validation](guide/server/validation.md#custom-validation).

The `validate()` function of `static schema`, which checks the whole model,
moves to [`static validate()`](api/server/model.md#static-validate) of the
model, and throws on setup in `static schema`:

```js
// 7.x
static schema = {
  validate({ data }) {
    return !data.isAvailable || data.stock > 0
  }
}
// 8.x
static validate({ data }) {
  return !data.isAvailable || data.stock > 0
}
```

Their messages, like those of formats, complete the sentence
`The {field} field {message}.` of the admin, e.g.
`throw new Error('must be unique')`.

Formats of apps are Zod schemas, in the `formats` option of
`createObjectionAdapter()`. Keywords and types of apps are gone: use
`validate()` or shared schemas instead.

```js
// 7.x
new Application({
  validator: new Validator({
    formats: {
      slug: { validate: value => /^[a-z-]+$/.test(value), message: 'is no slug' }
    }
  })
})
// 8.x
createObjectionAdapter(app, {
  formats: { slug: z.string().regex(/^[a-z-]+$/, 'is no slug') }
})
```

These are removed: `Validator`, `app.validator`, `app.compileJsonSchema()`,
`app.compileDitoSchema()`, `app.createValidationError()`,
`Model.createValidator()`, `Model.getValidator()`, `addRelationSchemas()`,
and the exports `keywords`, `formats` and `types`. The package
`@ditojs/schema` holds the keywords of model schemas, their types and
`convertSchema()`, which converts them to Zod, see
[`convertSchema()`](api/server/validation.md#convertschema). The admin's
formats and keywords that it held in 7.x are part of the admin. The types
`Schema` and `SchemaType` are exports of `@ditojs/schema` instead of
`@ditojs/server`, next to the new `ValidateResult`.

### Keywords

Model schemas are no JSON schemas any more: they use Dito.js' own keywords,
which describe objects, maps, variants and unions more directly. `type`,
`nullable`, `required: true`, `default`, `enum`, `validate`, the checks of
strings, numbers and arrays, `items` and `properties` stay. The others change:

| 7.x                                                         | 8.x                                                                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `definitions`, `$ref: '#Address'`                           | A constant, `address`, spread where it's extended: `{ ...address, nullable: true }`                                                                         |
| `$ref` to the schema that contains it                       | A function: `items: () => section`                                                                                                                          |
| `allOf: [base, { properties }]`                             | `properties: { ...base.properties, ... }`                                                                                                                   |
| `anyOf`, `oneOf`                                            | `union: [...]`                                                                                                                                              |
| `discriminator` and `oneOf` with `const` tags               | `variants: { print: { properties }, audio: { properties } }`, with `discriminator: 'format'` for other tags than `type`, and shared `properties` next to it |
| `const: 'a'`                                                | `enum: ['a']`                                                                                                                                               |
| `prefixItems`, `items: false`                               | `tuple: [...]`, exactly these items; `items` next to it for further ones                                                                                    |
| `additionalProperties: false`                               | Leave it out: objects with `properties` hold no other keys                                                                                                  |
| `additionalProperties: true`, `unevaluatedProperties: true` | `values: true`                                                                                                                                              |
| `additionalProperties: schema`                              | `values: schema`                                                                                                                                            |
| `patternProperties: { '^[a-z]+$': schema }`                 | `keys: '^[a-z]+$', values: schema`, without `properties`                                                                                                    |
| `propertyNames: { enum: [...] }`                            | `keys: [...]`                                                                                                                                               |
| `required: ['title']`                                       | `required: true` on `title`                                                                                                                                 |
| `instanceof: 'Buffer'`                                      | `type: 'buffer'`                                                                                                                                            |
| `multipleOf: 0.01`                                          | `decimals: 2`, or `validate`                                                                                                                                |
| `title`, `description`, `$comment`, `examples`, `$id`       | Comments in the code. `description` no longer becomes a comment in migrations.                                                                              |

The messages of the keywords of JSON Schema change to plain words: union
failures report `must be one of the allowed values` instead of
`must match exactly one schema in oneOf` or `must match a schema in anyOf`,
unknown keys `must not contain the key "subtitle"` instead of
`must NOT have additional properties`, and an `enum` of one value
`must be "draft"` instead of `must be equal to constant`.

## Errors

`ControllerError` is gone. Handlers and middleware throw the errors of
`@ditojs/app` as before, or `HttpError` of `@ditojs/server`. `DatabaseError`,
`GraphError`, `ModelError`, `QueryBuilderError` and `RelationError` are exports
of `@ditojs/objection`:

| 7.x                                         | 8.x                                                           |
| ------------------------------------------- | ------------------------------------------------------------- |
| `new ControllerError(controller, message)`  | `new HttpError(400, message)`                                 |
| `ctx.throw(404)`                            | `throw new HttpError(404)`                                    |
| A `ValidationError` of the app's own checks | `createValidationError(issues)`, or `ValidationError`         |
| `handleError()` of the app's own middleware | The errors of `createHono()` and `createApi()` answer as JSON |

- Error bodies also hold the `status`: `{ message, status }`, with the data of
  the error, e.g. `type`, `code` and `errors`.
- Requests that `authorize` denies answer 403 with `Forbidden` for logged-in
  users, and 401 with `Unauthorized` without a login, instead of 401 with
  `Unauthorized Access` for both.
- Invalid queries answer 400 with the type `ParameterValidation` and the
  message `The query is not valid.`, invalid bodies with `BodyValidation` and
  `The body is not valid.`. Their `errors` hold the `message` and Zod's code as
  `keyword`, without `params`.
- Other errors answer `{ message: 'Internal Server Error', status: 500 }`
  instead of `{ message: 'An error has occurred.' }`, also in development,
  where 7.x sent their messages.
- Errors answer as JSON whatever the request accepts, also unknown paths, with
  404 and `Not Found`.
- Bodies that aren't valid JSON answer 400. Other bodies, e.g. of type
  `application/x-www-form-urlencoded`, are no longer parsed: actions get JSON
  bodies only.
- `ResponseError`s with a status of 500 or above send the generic message of
  their status unless they set `expose: true` (7.x sent their message).
- Only errors with a status of 500 and above and those of other libraries are
  reported, to `onError`. 7.x emitted all of them as `'error'` on the app.

## Types

The published types of `@ditojs/app` and `@ditojs/objection` are generated from
their sources instead of written by hand. Where the two disagreed, the types changed:

- `Model.definition` holds the merged definitions: `hooks` are arrays of
  handlers, `assets` is `null` without assets, and `properties` and
  `relations` are plain objects. `getRelations()` and `getRelation()` return
  dito's relations, `static schema` takes a partial schema, and
  `getReference()` also takes id arrays and objects.
- `Storage` takes the type of its config as `Storage<$Config>`, its file
  methods need only `{ key }`, `convertAssetFile()` takes partial file
  objects, and `AssetFileObject.url` is optional.
- The options of `new Application()` are optional, and `app.config` has the
  type of the resolved config.
- `FromModel` types properties of `type: 'asset'` as `AssetFileObject`.
- `@ditojs/objection` exports the types `ModelDefinition`, `Relation` and
  `UserModelClass`.
- Module augmentations of `ApplicationConfig`, `ApplicationServices` and
  `ApplicationStorages` declare `module '@ditojs/app'` instead of
  `'@ditojs/server'`.
- `@ditojs/server` exports an `Authorize` type, which isn't generic, and a
  `Service` interface, which differ from those of 7.x: the `Service` class is
  of `@ditojs/app`.
- These types are removed without replacement: `ModelFilterFunction`,
  `ModelFilter`, `ModelFilters`, `QueryFilterTypes`, `QueryFilterDefinition`,
  `QueryFilters`, `ControllerAsset`, `ControllerAssets`, `ValidationOptions`,
  `ValidatorOptions`, `CompiledParametersValidator`, `ApplicationControllers`
  and `ApplicationRouter`.

| 7.x                                                                | 8.x                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| `KoaContext`, `KoaContextState`                                    | `HandlerContext`, `RequestContext`, `DitoContext`              |
| `KoaSession`                                                       | `Session` of `@ditojs/auth`                                    |
| `AdminConfig`                                                      | `CreateAdminOptions` of `@ditojs/admin/server`                 |
| `ApiConfig`, `ApiResource`, `HttpMethod`                           | The types of the same names of `@ditojs/admin`                 |
| The types of the controller classes, e.g. `ModelControllerActions` | `ControllerDefinition`, `ModelControllerDefinition`, `Actions` |
| `OrArrayOf`, `ModelDataProperties`, `JSONSchemaType` and the like  | Removed                                                        |
