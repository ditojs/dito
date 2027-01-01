# Controllers

> The model controllers on this page are those of `@ditojs/objection`. For apps
> on Drizzle, see
> [Model Controllers](../../../packages/drizzle/README.md#model-controllers).

Controllers map HTTP routes to code. A controller is a plain object with a
`path` and a map of `actions`. Three packages work together:

- `@ditojs/server` defines controllers with `defineController()`, turns them
  into an API with `createApi()`, and serves it with [Hono](https://hono.dev).
- `@ditojs/objection` gives a model its REST routes with
  `defineModelController()`, and connects the database of the application.
- `@ditojs/auth` adds users and sessions, see [Users](./users.md).

The [Controllers API](../../api/server/controllers.md) describes every option
and type.

## Controller

The keys of `actions` name the HTTP method and the path of each action, below
the controller's path. Their values are the handlers:

```js
import { defineController } from '@ditojs/server'

export const shop = defineController({
  path: 'shop',
  authorize: true,
  actions: {
    // GET /api/shop
    'get': () => ({ name: 'The Bookshop', isOpen: true }),

    // GET /api/shop/opening-hours
    'get opening-hours': () => [{ day: 'Monday', from: '9:00', to: '18:00' }]
  }
})
```

A handler gets one object, its context. It is
[Hono's context](https://hono.dev/docs/api/context), with `req`, `header()`,
`status()`, `redirect()` and its other members, and adds these:

| Key        | Description                                              |
| ---------- | -------------------------------------------------------- |
| `query`    | The query parameters, see [Parameters](#parameters).     |
| `data`     | The JSON data of a write, see [Parameters](#parameters). |
| `params`   | The parameters of the path, as strings.                  |
| `user`     | The signed-in user, or `null`.                           |
| `database` | What queries run on, see [Transactions](#transactions).  |
| `action`   | The key of the action, such as `get opening-hours`.      |
| `logger`   | The logger of the request, see [Serving](#serving).      |
| `next`     | Runs the handler beneath, see [Mixins](#mixins).         |

Functions that take Hono's context take it as it is, such as `sendFile()` and
Hono's helpers for cookies.

What a handler returns becomes the response:

- Data is sent as JSON, with the status 200 or the one of `status()`.
- `undefined` responds with 204 and no body.
- A `Response` is sent as it is, such as the result of `redirect()` or of
  `sendFile()`. Headers set with `header()` are added to it.

```js
import { defineController, sendFile } from '@ditojs/server'

export const reports = defineController({
  path: 'reports',
  authorize: 'admin',
  actions: {
    // GET /api/reports/sales
    'get sales': async context => {
      const csv = await createSalesReport()
      return sendFile(context, csv, { filename: 'sales.csv' })
    }
  }
})
```

`sendFile()` takes a string, a buffer or a stream, and sets the type from the
extension of `filename`. With `inline: true`, browsers show the file instead of
downloading it.

Every action needs `authorize`, on itself, its controller or a mixin, so that
no route is public by omission. `createApi()` throws for actions without it,
see [Authorization](#authorization).

## Serving

`createApi()` turns controllers into a Hono app. Route it in the app of
`createHono()`, and serve that with `serve()`:

```js
import { createApi, createHono } from '@ditojs/server'
import { serve } from '@ditojs/server/node'
import app from './app.js'
import * as controllers from './controllers/index.js'

await app.setup()

const hono = createHono()
hono.route('/api', createApi({ controllers }))

await serve(hono, { port: 8080, services: [app] })
```

- `controllers` is a list of controllers, or an object such as the namespace of
  a module. Of an object, only the values that are controllers count, so the
  module can export other things too.
- `adapter` is derived automatically from the model controllers or `users`, see
  [`createApi()`](../../api/server/controllers.md#createapi). The
  [adapter](application.md#the-adapter) passes its knex instance to the
  handlers as `database`, runs their transactions, and converts database errors
  to responses.
- `users` are the users of the API, see
  [Users and sessions](#users-and-sessions). Without them, `user` is always
  `null`, and `authorize` can't name roles.
- `onError` gets every error that responds with 500 or above, and those of
  other libraries. By default, it logs them with `error()` of the request's
  `logger`, and without one with `console.error()`.

`createHono()` creates a Hono app with Dito.js' JSON errors, also for unknown
paths, and with Hono's standard middleware: secure headers, a CSRF check and a
body limit of 1 MB are on, CORS and ETags are off. Its
[options](../../api/server/controllers.md#createhono) configure each, and
`proxy` sets the number of reverse proxies in front of the app. The proxy has
to set `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For` itself, as
clients could otherwise send their own. Add routes and middleware of your own
as on any Hono app.

With `logger`, the app logs each request of its APIs and each failed one, such
as unknown paths, with the method, path, status and duration, and handlers get
a `logger` that adds the id of the request to what they log. Errors are logged
with it too, and each response carries the id in the `X-Request-Id` header, so
that reports of problems can name it. Pass the logger of the application:

```js
const hono = createHono({ logger: app.logger })
```

```js
'post :id/refund': async ({ logger, params }) => {
  logger.info({ orderId: params.id }, 'Refunding order')
  // …
}
```

Models and services log with `app.logger`, which is the logger of the request
only while `app.requestStorage` holds it. To give them the id of the request
and of its user too, run each request with it:

```js
const hono = createHono({
  logger: app.logger,
  middleware: [
    (c, next) => {
      // A getter, as `createApi()` adds the user to the logger later:
      const locals = { get logger() { return c.var.logger } }
      return app.requestStorage.run(locals, next)
    }
  ]
})
```

`serve()` of `@ditojs/server/node` listens with `@hono/node-server`. It starts
its `services` in order before the server listens, and stops them in reverse
order after it has stopped: pass the application, so that its
[services](services.md#lifecycle) start and stop with the server. It resolves
to `{ server, close }`, and also closes on `SIGINT` and `SIGTERM`.

An app can route several APIs, each with its own controllers and users, such
as `/api` and `/api/admin`. The middleware of an API only runs on its own
actions, and paths that no action matches go on to the routes that follow.

## Paths

`path` is the path of a controller below the API. By default, `createApi()`
hyphenates static path segments (`orderLines` → `order-lines`) while keeping
parameters such as `:orderId` unchanged; pass `normalizePaths: false` to
`createApi()` to keep paths as written. Paths have no leading, trailing or
double slashes. In the app of `createHono()`, requests may end in a slash.

The key of an action is its method, `get`, `post`, `put`, `patch` or
`delete`, alone or followed by a space and a path: `'get'`,
`'get opening-hours'`, `'post :id/publish'`. Paths use
[Hono's syntax](https://hono.dev/docs/api/routing), with parameters such as
`:year` and patterns such as `:year{[0-9]+}`. Handlers read them from
`params`:

```js
'get published/:year': ({ params }) => findPublishedBooks(Number(params.year))
```

Routes with static segments match before those with parameters, also across
controllers: `get featured` wins over `get :id`. `createApi()` throws for two
actions with the same method and path.

The path of a controller may hold parameters too, but not `:id`, which
belongs to the actions of records. `controllers` nests controllers below the
path of another one. They share nothing else with it:

```js
export const orders = defineController({
  path: 'orders',
  authorize: 'admin',
  actions: {
    'get :id': ({ params }) => findOrder(params.id)
  },
  controllers: [
    defineController({
      // GET /api/orders/:orderId/invoices
      path: ':orderId/invoices',
      authorize: 'admin',
      actions: {
        get: ({ params }) => findInvoices(params.orderId)
      }
    })
  ]
})
```

## Action options

Instead of a function, an action can be an object with its `handler` and
settings:

```js
'post :id/publish': {
  authorize: 'editor',
  handler: ({ params }) => publishBook(params.id)
}
```

- `authorize`: who may call the action, see [Authorization](#authorization).
- `query` and `data`: schemas that validate the request, see
  [Parameters](#parameters).
- `transacted`: whether the action runs in a transaction, see
  [Transactions](#transactions).
- `middleware`: Hono middleware of this action, see [Middleware](#middleware).

`authorize`, `transacted` and `middleware` can also be set on the controller
and on [mixins](#mixins), for all their actions. The setting of an action wins
over the one of its controller.

## Parameters

Without schemas, `query` holds the query parameters as strings, with the first
value of repeated ones. `data` is the parsed JSON body of a write, `{}` when it
is empty, and `undefined` for other types, such as form data, which handlers
read from `req`. Reads have no data. Invalid JSON responds with 400.

`defineAction()` validates the query and the body with
[Zod](https://zod.dev) schemas, and types `query` and `data` of the handler
from them:

```js
import { defineAction, defineController } from '@ditojs/server'
import { z } from 'zod'

export const books = defineController({
  path: 'books',
  authorize: true,
  actions: {
    // GET /api/books/search?text=garden&limit=10
    'get search': defineAction({
      query: z.object({
        text: z.string(),
        limit: z.number().int().max(100).default(20)
      }),
      handler: ({ query: { text, limit } }) => searchBooks(text, limit)
    }),

    // POST /api/books/:id/reviews
    'post :id/reviews': defineAction({
      authorize: 'customer',
      data: z.object({
        rating: z.number().int().min(1).max(5),
        text: z.string().optional()
      }),
      handler: ({ params, data, user }) =>
        addReview(params.id, { ...data, userId: user.id })
    })
  }
})
```

Query values arrive as strings. Before the schema validates them, Dito.js
converts them to the numbers, booleans and dates that the schema expects, and
collects the values of repeated keys for arrays: `?tag=a&tag=b` for
`z.array(z.string())`. Values that don't convert stay strings, for the schema
to reject.

Invalid requests respond with 400 and the errors by the path of the invalid
value:

```json
{
  "type": "BodyValidation",
  "message": "The body is not valid.",
  "status": 400,
  "errors": {
    "rating": [
      {
        "message": "Invalid input: expected number, received string",
        "keyword": "invalid_type"
      }
    ]
  }
}
```

The messages and keywords are those of Zod's issues. Invalid queries respond
with the type `ParameterValidation`. The data of
models is validated by the models themselves, see
[Validation](validation.md).

## Errors

Throw an `HttpError` to respond with a status. Its second argument is the
message, or an object with `message`, `type`, `code`, `errors` and more data
for the body:

```js
import { HttpError } from '@ditojs/server'

'post :id/publish': async ({ params }) => {
  const book = await findBook(params.id)
  if (!book) throw new HttpError(404)
  if (book.publishedAt) {
    throw new HttpError(409, {
      message: 'The book is already published.',
      code: 'already-published'
    })
  }
  return publishBook(book)
}
```

Errors respond with JSON: `{ type, message, status, code, errors }`. Without
a message, the title of the status is used, such as `Not Found`. Other errors
respond with 500 and without their message, and go to `onError`. With
`createObjectionAdapter()`, the [errors](errors.md) of the application and
its database respond with their own status.

`createValidationError()` creates the 400 error of invalid data from a list of
issues, each with a `message` and the `path` of the invalid value:

```js
import { createValidationError } from '@ditojs/server'

throw createValidationError([
  { message: 'is already taken', path: ['email'], code: 'unique' }
])
```

## Authorization

`authorize` decides who may call an action:

- `true`: everyone.
- `false`: nobody. The action stays routed, and denies every request.
- A role: signed-in users with it in their `roles`.
- A function of the request's context, `{ user, params, req, … }`, which lets
  the user in only by returning `true`. It may be asynchronous.
- A list of roles and functions: any of them lets the user in. The functions
  only run if no role does.

Denied requests respond with 401 without a user, and with 403 with one. In
TypeScript, `authorize` also decides whether the `user` of a handler can be
`null`, see [The type of user](../../api/server/controllers.md#the-type-of-user).

Staff notes belong to the user who wrote them: everyone on the staff may read
them, but only their author or an admin may change them:

```js
import { defineController } from '@ditojs/server'

const isAuthor = async ({ user, params, database }) =>
  !!user && (await findNote(database, params.id))?.userId === user.id

export const notes = defineController({
  path: 'notes',
  authorize: ['editor', 'sales', 'admin'],
  actions: {
    'get': ({ database }) => findNotes(database),
    'patch :id': {
      authorize: ['admin', isAuthor],
      handler: ({ database, params, data }) =>
        updateNote(database, params.id, data)
    }
  }
})
```

`isAuthorized(context, authorize)` checks the same values in your own code,
such as in a handler that returns more to some users:

```js
import { isAuthorized } from '@ditojs/server'

'get :id': async context => {
  const book = await findBook(context.params.id)
  return (await isAuthorized(context, 'admin')) ? book : toPublicBook(book)
}
```

Who the user is comes from the `users` of the API, see
[Users and sessions](#users-and-sessions).

## Mixins

A mixin is a controller without a `path`: a reusable part with settings,
middleware and actions, made with `defineMixin()`. Controllers list theirs in
`mixins`, and mixins can list other mixins:

```js
import { defineController, defineMixin, sendFile } from '@ditojs/server'

const staffOnly = defineMixin({
  authorize: ['editor', 'admin']
})

const exportable = defineMixin({
  actions: {
    'get export': {
      authorize: 'admin',
      handler: context =>
        sendFile(context, createExport(), { filename: 'export.csv' })
    }
  }
})

export const books = defineController({
  path: 'books',
  mixins: [staffOnly, exportable],
  actions: {
    get: () => findBooks()
  }
})
```

The mixins and the controller are layers, in the order of `mixins`, with the
controller last. Settings come from the last layer that has them, and an
action's own settings win over those of the layers. The settings of a mixin
with actions only count for its own actions, except for its middleware, which
runs on all actions. The settings of a mixin without actions count for all
actions.

The settings of a mixin are defaults, which those of the controller replace.
What an action of a mixin needs whatever its controller sets, such as
`authorize: 'admin'` of `get export` above, goes on the action.

When several layers have a handler for the same key, each wraps the one
beneath: `next()` runs it and returns its result. A handler can change its
context before, such as `context.data`, and the result after:

```js
const audited = defineMixin({
  actions: {
    'patch :id': async ({ user, params, next }) => {
      const result = await next()
      await logChange(user, params.id)
      return result
    }
  }
})
```

The actions of mixins are routed along with those of the controller. In the
controller, an object without `handler` keeps the handler of a mixin and adds
settings:

```js
actions: {
  'get export': { authorize: ['editor', 'admin'] }
}
```

## Middleware

`middleware` takes [Hono middleware](https://hono.dev/docs/guides/middleware),
one or a list, on actions, controllers and mixins. It reads what handlers get
in their context from `c.var`: `c.var.user`, `c.var.database`,
`c.var.action` and `c.var.data`.

```js
import { defineController } from '@ditojs/server'

const noStore = async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
}

export const account = defineController({
  path: 'account',
  authorize: 'customer',
  middleware: noStore,
  actions: {
    get: ({ user }) => findAccount(user.id)
  }
})
```

For each request, Dito.js runs the middleware of the API's `users`, connects
the database and loads the user. It then authorizes the action, validates its
query and body, and starts its transaction. The middleware of the layers runs
after that, then the one of the action, then the handler. Middleware that has
to run before all of this belongs to the Hono app, with `hono.use()`.

## Transactions

With an adapter, the actions `post`, `put`, `patch` and `delete` run in a
database transaction. It is committed when the action succeeds, and rolled
back when it throws. `transacted: false` turns it off for an action or a
controller, such as for actions that run their own transactions, and
`transacted: true` runs a `get` action in one.

`database` is what queries run on: with `createObjectionAdapter()`, the knex
instance of the adapter, and inside a transaction, the transaction. Pass
it to every query of the action, see [Queries](queries.md#transactions):

```js
'post :id/publish': async ({ database, params }) => {
  const book = await Book.query(database)
    .patchAndFetchById(params.id, { publishedAt: new Date() })
    .throwIfNotFound()
  await Change.query(database).insert({ bookId: book.id, type: 'published' })
  return book
}
```

`afterCommit()` runs a function once the request has succeeded and its
transaction is committed, before the response goes out. Use it for effects
that must not happen when the transaction rolls back, such as emails:

```js
import { afterCommit } from '@ditojs/server'

'post': async ({ database, data }) => {
  const order = await Order.query(database).insertAndFetch(data)
  await afterCommit(() => sendConfirmation(order))
  return order
}
```

It can be called from anywhere in the code of a request, also from models and
services. Errors of the function go to `onError`, and the request still
responds. Outside of a request, the function runs at once.

## Model controllers

`defineModelController()` of `@ditojs/objection` gives a [model](models.md)
its REST routes. It has default handlers for five actions, which are only
routed when `actions` lists them. `true` routes the default handler as it is,
and an object without `handler` adds settings to it:

```js
import { defineModelController } from '@ditojs/objection'
import { Book } from '../models/index.js'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  actions: {
    'get': true,
    'post': true,
    'get :id': true,
    'patch :id': true,
    'delete :id': { authorize: 'admin' }
  }
})
```

| Action       | Default handler                                                         |
| ------------ | ----------------------------------------------------------------------- |
| `get`        | Finds the records, with the query parameters of the request.            |
| `post`       | Inserts a record. Responds with 201, the record and its `Location`.     |
| `get :id`    | Finds one record.                                                       |
| `patch :id`  | Changes the properties of a record that the body holds.                 |
| `delete :id` | Deletes a record, and responds with the number of records, `{ count }`. |

Missing records respond with 404, ids of the wrong type with 400, and data
that the model doesn't accept with its
[validation errors](errors.md#validation-errors). `post` and `patch :id` take
one record as an object.

Model controllers take all the settings of controllers, and work with mixins,
middleware and nested `controllers` in the same way.

### Query parameters

`get` applies three query parameters of the request: `filter`, `order` and
`range`. Other parameters respond with 400. A `get` with `range` responds
with `{ total, results }`:

```
GET /api/books?order=title&range=0,19
GET /api/books?filter=price:10,20&filter=title:"contains","garden"
```

- `filter` applies the [filters](#filters) of the controller.
- `order` sorts by a property that clients see, `asc` or `desc`:
  `order=title desc`. A third word, `first` or `last`, places the `null`
  values. It replaces the `orderBy` of `find`.
- `range` is the first and the last row, counted from 0.

### Settings

These settings apply to the queries of the default handlers:

- `find` says what all actions find and load, see
  [Finding records](#finding-records).
- `filters` declares the filters that requests may use with the `filter`
  parameter, see [Filters](#filters).
- `post` and `patch :id` only write what clients may: they leave out
  [hidden](models.md) properties and versions in the body, also in the
  related records of graphs, and `patch :id` the id, which the path gives.
- `maxRows` is the most rows that a list answers, 1000 by default. Longer
  lists answer 400 and need a `range` within it. The admin sends a `range`
  for lists that [paginate](../admin/views.md). Set a higher number, or
  `Infinity` for no limit. A `limit()` that a `find` shape sets stays.
- `graph: true` saves with the [graph methods](queries.md#graphs), so that
  `post` and `patch :id` also save related records in the body, see
  [Saving related records](#saving-related-records).

```js
export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: true,
  find: { where: { published: true } },
  filters: { title: defineTextFilter() },
  actions: { 'get': true, 'get :id': true }
})
```

### Finding records

`find` says which records every action of the controller finds, and what it
loads of them. It is a shape, plain data with these keys, all optional:

- `properties` names the properties to load: `{ id: true, title: true }`.
  Without it, all are loaded. [Hidden](models.md) properties are never sent,
  whatever it names.
- `with` names the relations to load, each with a shape of its own, which can
  have all of these keys again. `true` loads all properties of a relation.

Instead of a shape, `find` and a relation in `with` also take the name of one
of the [shapes of the model](queries.md#named-shapes): `find: 'listed'`.

- `where` holds the conditions by property, which all have to hold:
  `{ customerId: 1 }`. An object compares with `eq`, `ne`, `gt`, `gte`, `lt`,
  `lte`, `in`, `notIn`, `like`, `notLike`, `ilike`, `notIlike`,
  `isNull: true` or `isNotNull: true`, such as `{ year: { gte: 2000 } }`.
  `AND` and `OR` take lists of conditions, and `NOT` one.
- `orderBy` sorts by properties: `{ title: 'asc' }`.
- `modify` is a function that changes the query of Objection, for what the
  data can't say, such as joins and computed columns. It runs after the rest.

Shapes are strict: other keys throw, and so do conditions that compare with
`null` or `undefined`, which would find no records, or all of them.

`find` can also be a function of the
[context](../../api/server/controllers.md#handler-context) that returns the
shape. With it, customers only find their own orders, in the
list, by id, and in `fetchRecord()` of their own actions. Record actions
respond with 404 for the others, before their handlers run. This check only
reads the id of the record within `where`, so conditions belong there, not in
`modify`:

```js
export const orders = defineModelController({
  model: Order,
  path: 'orders',
  authorize: 'customer',
  find: ({ user }) => ({
    where: { customerId: user.id },
    with: { lines: { orderBy: { position: 'asc' } } }
  }),
  actions: { 'get': true, 'get :id': true, 'patch :id': true }
})
```

Shapes are data, so apps share them as constants and combine them by spread.

Saves have to leave their records within `where` of `find`: `post` and
`patch :id` respond with 404 and roll back when the saved record falls outside
of it, such as an order that a customer moves to another customer. Saves in
[relations](#relations) also keep their records in the parent. With
`transacted: false`, there is nothing to roll back, and the save stays.

`find` doesn't set what `post` inserts: set such values in its handler, see
[Custom actions](#custom-actions). `delete :id` only deletes records that
`find` finds.

`find` says which records exist for a user, not who may run an action: that
stays with `authorize`, see [Authorization](#authorization).

### List actions

A controller often has more than one list: the one of its `get`, and others
for the options of a select, or for a part of its records.
`defineListAction()` declares such a list. It takes a `find` of its own,
which is used as it is: the list doesn't take over the `properties`, `with`,
`orderBy` or `modify` of the controller. Only the `where` of the controller
stays, so the list can only narrow down which records the controller finds:

```js
import { defineListAction, defineModelController } from '@ditojs/objection'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: true,
  find: { where: { published: true } },
  actions: {
    'get': true,

    // GET /api/books/recent
    'get recent': defineListAction(() => ({
      where: { publishedAt: { gt: getLastMonth() } }
    })),

    // GET /api/books/options, all of them for a select:
    'get options': defineListAction({
      find: { properties: { id: true, title: true } },
      maxRows: Infinity
    })
  }
})
```

These lists take the same [query parameters](#query-parameters) as `get`,
and the `maxRows` of the controller unless they set their own. Handlers that
do more with a list load it with `fetchRecords()`, which takes the same
argument. For requests with `range`, it returns `{ total, results }`:

```js
'get titles': async ({ fetchRecords }) => {
  const list = await fetchRecords({ maxRows: Infinity })
  const books = Array.isArray(list) ? list : list.results
  return books.map(({ title }) => title)
}
```

### Filters

`filters` maps each name of `filter=name:arguments` to a schema, which
validates the value, and a `where`, which turns it into a condition. The
arguments are JSON values separated by commas, and several filters are
combined with AND:

```js
import { z } from 'zod'
import {
  defineDateRangeFilter,
  defineFilter,
  defineModelController,
  defineTextFilter
} from '@ditojs/objection'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: true,
  filters: {
    // A schema alone filters by the property of the name:
    genre: z.string(),
    price: defineFilter({
      schema: z.tuple([z.coerce.number(), z.coerce.number()]),
      where: ({ value }) => query => query.whereBetween('price', value)
    }),
    // A `where` gets the context of the request too:
    mine: defineFilter({
      schema: z.boolean(),
      where: ({ value, user }) => (value ? { authorId: user.id } : undefined)
    }),
    // The filters of the admin's filter panels:
    title: defineTextFilter(),
    search: defineTextFilter(['title', 'summary']),
    publishedAt: defineDateRangeFilter()
  },
  actions: { get: true }
})
```

```text
GET /api/books?filter=title:"contains","garden"&filter=price:5,20
```

- A `where` returns the values of properties, or a function that adds
  conditions to the query. It can only add conditions: to filter by related
  models, use a `whereExists()` subquery. Without a result, the filter is
  skipped.
- The string of one argument is converted to the number or boolean that the
  schema expects. Several arguments arrive as an array of strings, with `''`
  for `null`, for a tuple that coerces them.
- A `!` before the name negates a filter: `filter=!genre:"poetry"`.
- Filters that the controller doesn't declare respond with 400, and so do
  values that the schema doesn't accept, with their
  [validation errors](errors.md#validation-errors).
- `defineTextFilter()` and `defineDateRangeFilter()` take what the admin's
  `text` and `date-range` [filters](../admin/lists.md) send, and filter by
  the property of their name, or by those they are given.

### Saving related records

With `graph: true`, `post` and `patch :id` save the record, the records that
it [owns](relations.md#owners), and links to others that only change the record
itself or a join table. The `authorize` of a controller doesn't cover the
records of other models, so relations whose records a save also creates or
changes need their name in `graph`:

```js
export const customers = defineModelController({
  model: Customer,
  path: 'customers',
  authorize: 'sales',
  // Saves of customers also add, move and remove their orders:
  graph: { related: ['orders'] },
  actions: { 'get :id': true, 'patch :id': true }
})
```

What decides is which table holds the foreign key of a relation that isn't an
owner:

| Key                                            | With an id or `#ref` | Other records   |
| ---------------------------------------------- | -------------------- | --------------- |
| On the record (`belongsTo`) or in a join table | Links the record.    | Needs the name. |
| On the related records (`hasMany`, `hasOne`)   | Needs the name.      | Needs the name. |

- Without the name, the save responds with 400 and stores nothing. This goes
  for any value of relations whose key is on the related records, also `[]`,
  `null` and rows with `#removed`, as these change the related records too.
  Forms that only show such a list exclude it from their data with
  `exclude: true`.
- Names are paths from the model of the controller, such as `'sets.cuts'` for
  the cuts of the sets that it owns. Relations within a named one need names of
  their own, while what its records own is saved with them.
- `defineModelController()` throws for names of unknown relations, and of
  owners, which need none.
- Records are linked by the properties that the relation refers to, mostly their
  id, and by all of them if it is composite. On Objection, records whose id is
  hidden count as new.
- On Objection, relations with `graphOptions` that set `added`, or `removed` to
  `'delete'`, always need the name, as their links change the related records.
- On Objection, `post` can create the records of named `hasMany` and `hasOne`
  relations, but not move existing ones to the new record. `patch :id` does both.

The [graph methods](queries.md#graphs) of models don't check names, also not in
handlers that call them.

### Stale saves

Two editors can load the same record. The second save then overwrites the
first. To refuse the second save, a model marks the property that holds its
version, a `timestamp` or an `integer`. This is also known as optimistic
locking.

```js
export class Book extends TimestampedModel {
  static properties = {
    updatedAt: {
      type: 'timestamp',
      default: 'now()',
      version: true
    }
  }
}
```

The definition replaces that of `TimestampedModel`, so it repeats its
`default`. Every update of the model writes the next version: the current time,
or the integer plus one.

The `Dito-Record-Version` header lets writes check the version they loaded and
fail with status 412 when another write changed the record first, see
[Record versions](../../api/server/controllers.md#record-versions).

The forms of the admin send the version of the record they loaded with every
save. To keep saves from failing and losing many edits, they also ask for the
version on edits and when the window gets the focus, at most every 30 seconds.
If it changed, forms without edits load the latest record, and forms with
edits offer to. If the user declines, the form stops checking until it loads
again, and saving fails with 412.

Only the version of the record that a request addresses counts. Saves that send
the version write the next one also when they only change relations, so a save
of only a book's chapters still changes the book's version. A chapter saved
through a controller of its own doesn't change the book's version, unless the
app also updates the book.

The check locks the row of the record until the transaction of the save ends,
so two saves with the same version can't both pass. With `transacted: false`,
nothing locks the row, and two such saves can both pass.

Timestamps need columns that store milliseconds. On columns that store whole
seconds, two saves within one second write the same version, so use an
`integer` there.

### Deltas

Forms of controllers with `delta: true` save only what they changed:

```js
export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  graph: true,
  delta: true,
  actions: { 'get :id': true, 'patch :id': true }
})
```

The actions that send the version also send the relations that the record
holds in the `Dito-Record-Graph` header, and forms patch a delta, a body with
`'#delta': true` at its root:

- Values that changed, whole.
- The rows of to-many relations that changed, by their id and with only the
  values that changed. New rows come whole, and removed rows as
  `{ id, '#removed': true }`, which the `removed` setting in the
  `graphOptions` of their relation deletes or unrelates. Rows that a delta
  leaves out stay as they are, unlike in `patchGraph()` without
  `{ delta: true }`. So `patchGraph()` with `{ delta: true }` takes no
  `removed` settings in its `relations` option.
- To-one records with the same id, by their id and with only the values that
  changed. Other records come whole, and `null` removes them. The to-many
  relations of records that come whole keep the rows that they leave out too.

Controllers without `graph` write no relations, so their deltas hold the
relations that changed whole, like other values.

A delta lists changes to the record that the form loaded, so it relies on
[stale saves](#stale-saves) to fail if the record changed since. Controllers
take deltas only if their model has a version, and refuse deltas without
`Dito-Record-Version` with status 428. Forms without a version send whole
records. A delta without changes keeps the version, so saving an unchanged form
doesn't refuse the saves of other editors.

Handlers and middleware of these patches receive only the delta as `data`. A
`patch :id` whose handler reads the whole record sets `delta: false`, so that
its forms send the whole record:

```js
'patch :id': {
  delta: false,
  handler: ({ database, id, data }) => updateBook(database, id, data)
}
```

### Custom actions

Model controllers route any other action too. A handler for one of the five
default keys wraps the default handler, which it runs with `next()`:

```js
export const notes = defineModelController({
  model: Note,
  path: 'notes',
  authorize: ['editor', 'admin'],
  actions: {
    'get': true,

    // Set the author of new notes:
    'post': context => {
      context.data = { ...context.data, userId: context.user.id }
      return context.next()
    },

    // Log the changes of notes:
    'patch :id': async ({ database, user, next }) => {
      const note = await next()
      await Change.query(database).insert({ noteId: note.id, userId: user.id })
      return note
    },

    // GET /api/notes/recent
    'get recent': ({ createQuery }) =>
      createQuery().orderBy('createdAt', 'desc').limit(10)
  }
})
```

`createQuery()` returns a new query of the controller's model on each call,
with the `find` of the controller, in the transaction of the action. It leaves
out the `filter`, `order` and `range` parameters of the request, which
`fetchRecords()` applies, see [List actions](#list-actions). Middleware reads
it as `c.var.createQuery`. Queries of other models, or without the `find` of
the controller, take `database`: `Change.query(database)`.

A handler that doesn't call `next()` replaces the default one. An action with
its own `query` schema keeps the parameters of the schema to its handler, and
the default handler applies the others:

```js
'get': defineAction({
  query: z.object({ shout: z.boolean() }),
  handler: async ({ query, next }) => {
    const books = await next()
    return books.map(({ title }) => ({
      title: query.shout ? title.toUpperCase() : title
    }))
  }
})
```

### Records

Actions whose path starts with `:id` are the actions of a record. Their
context has two more keys:

- `id` is the id of the path, converted to the type of the model's id. Invalid
  ids respond with 400.
- `fetchRecord()` loads the record through the `find` of the controller, or
  responds with 404. Each call reads it again, so that an action can respond
  with what it changed. It takes a `find` of its own, which is used as it is
  within the `where` of the controller, as for
  [list actions](#list-actions): `fetchRecord({ with: { chapters: true } })`.

```js
// POST /api/books/:id/publish
'post :id/publish': async ({ id, createQuery, fetchRecord }) => {
  const book = await fetchRecord()
  if (book.publishedAt) throw new HttpError(409)
  await createQuery().findById(id).patch({ publishedAt: new Date() })
  return fetchRecord()
}
```

Middleware reads them as `c.var.id` and `c.var.fetchRecord`.

Functions of `authorize` get both too, to decide by the record. Here admins
and the author of a note may change it, and others get a 403:

```js
'patch :id': {
  authorize: [
    'admin',
    async ({ user, fetchRecord }) =>
      !!user && (await fetchRecord()).userId === user.id
  ]
}
```

`resolveId` resolves the id of the path before it is validated, for aliases
such as a slug. It gets the `model` of the controller, and also resolves the id
of the parent in the routes of [relations](#relations). Mixins can set it too,
and the last layer that has it resolves the ids, as `users.defineActions()`
does for `self`, see [Users](users.md#actions):

```js
export const posts = defineModelController({
  model: Post,
  path: 'posts',
  authorize: true,
  resolveId: async ({ model, database, id }) =>
    /^\d+$/.test(id)
      ? id
      : (await model.query(database).findOne({ slug: id }))?.id,
  actions: { 'get :id': true }
})
```

Functions of `authorize` get the resolved id as `id`, and read it as sent
from `params.id`. If `resolveId` returns no id, as for unknown slugs or `self`
without a login, the action responds with 401, or with 404 to logged-in users.

## Relations

`relations` routes the related records of each record below their parent, by
the names of to-many [relations](relations.md). Each relation is a model
controller of the related model, with the same default actions:

```js
export const authors = defineModelController({
  model: Author,
  path: 'authors',
  authorize: 'editor',
  actions: { 'get :id': true, 'patch :id': true },
  relations: {
    books: {
      actions: {
        'get': true,
        'post': true,
        'get :id': true,
        'patch :id': true,
        'delete :id': true
      }
    }
  }
})
```

This serves `GET /api/authors/:parentId/books`,
`POST /api/authors/:parentId/books`,
`GET /api/authors/:parentId/books/:id` and so on. The name of the relation
gives the path, hyphenated by `createApi()` unless `normalizePaths: false` is
set.

- Relations that are [owners](relations.md#owners) create and delete their
  records. The others link existing records with `post`, by their `id` in the
  body along with the extra columns of the join table, and unlink them with
  `delete :id`.
- Ownership says whose the records are. Those of an owner belong to their
  parent: neither its actions nor saves with `graph: true` take them from
  another parent. The others exist on their own, so linking takes any of
  them, also one that another parent holds: in a has-many relation it then
  moves to this parent, as when a page moves in a tree. Make the relation an
  owner where each user has their own parents. Saves of the parent with
  `graph` only do so for relations that they
  [name](#saving-related-records).
- All actions only find the records of the parent, which the `find` of its
  controller has to find.
- In the context, `parentId` is the id of the parent, while `id` and
  `fetchRecord()` are those of the related record.
- Relations use the `graph`, `delta` and `transacted` of their controller,
  unless they set their own. They don't use its `find`, mixins or
  middleware, nor the names in its `graph`, which are paths from the parent.
- Relations that hold a single record aren't routed.

A relation is part of its parent: reading it needs the authorization of the
parent's `get :id`, and changing it also the one of the parent's `patch :id`,
whether the parent routes these actions or not. Functions of the parent's
`authorize` get the id of the parent as `params.id`. Changes that the
relation authorizes itself only need the authorization of the parent's
`get :id`, such as order lines that sales staff may add to an order that only
admins may change:

```js
export const orders = defineModelController({
  model: Order,
  path: 'orders',
  actions: {
    'get :id': { authorize: ['sales', 'admin'] },
    'patch :id': { authorize: 'admin' }
  },
  relations: {
    lines: {
      actions: {
        'get': true,
        'post': { authorize: 'sales' }
      }
    }
  }
})
```

In a controller with `authorize: true`, the relations are open as well, also for
changes, unless `get :id` and `patch :id` of the parent or the relation set
their own `authorize`.

Relations read the relations of their model, so define their controllers
after `app.setup()`.

## Uploads

Model controllers route the upload actions of their model's
[`assets`](storages.md) with `uploads: true`, or with an object using the same
keys as the model's `assets` (data paths, wildcards included) mapped to `true`
or overrides of `maxSize`, `extensions`, `maxFiles` and `authorize`:

```js
import { defineModelController } from '@ditojs/objection'

export const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  uploads: {
    cover: true,
    samplePages: { maxFiles: 10, authorize: 'admin' }
  },
  actions: { 'post': true, 'get :id': true, 'patch :id': true }
})
```

For the assets `cover` and `samplePages`, this adds
`POST /api/books/upload/cover` and `POST /api/books/upload/sample-pages`
(or `samplePages` with `normalizePaths: false` on `createApi()`). See
[Uploads](storages.md#uploads) for what they take and respond with.

Each upload can set its own `authorize`. Without it, the one of the controller
decides, not the one of `post` or `patch :id`: with `authorize: true` on the
controller, everyone can upload files.

The `maxSize` of the asset limits the size of its files, and `maxFiles` their
number in one request, by default 100: uploads over these limits answer 413.
Uploads without one of the `extensions` of the asset answer 415. Overrides only
apply to uploads, while saves check the files with the settings of the model.
Uploads take files only: other fields answer 400.

`uploads` reads the adapter of the model, so define such controllers once
`createObjectionAdapter()` has registered the model.

Controllers without a model add uploads with `defineUploads()` in `mixins`:

```js
import { defineController } from '@ditojs/server'
import { defineUploads } from '@ditojs/objection'

export const imports = defineController({
  path: 'imports',
  authorize: 'admin',
  mixins: [
    defineUploads(adapter, {
      catalog: {
        storage: 'imports',
        maxSize: '5MB',
        maxFiles: 1
      }
    })
  ]
})
```

Uploads need `serve()` of `@ditojs/server/node`, as they read Node's request.

## Users and sessions

`user` is the signed-in user of a request, whom `authorize` checks. Logging
in, sessions, passkeys, two-factor authentication, password resets and
confirmed access are described in [Users](./users.md). Model controllers
require confirmed access for changes of the passwords and usernames of
existing users, also in the graphs of other models.

## Admin

The admin interface is served by `createAdmin()` of `@ditojs/admin/server`,
see the [admin guide](../admin/index.md).
