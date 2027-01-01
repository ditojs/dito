# Controllers

Controllers map HTTP routes to actions. Two packages define and serve them:

| Package                                    | Exports                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@ditojs/server`](#ditojsserver)          | [`createHono()`](#createhono), [`createApi()`](#createapi), [`defineController()`](#definecontroller), [`defineMixin()`](#definemixin), [`defineAction()`](#defineaction), [`isAuthorized()`](#isauthorized), [`afterCommit()`](#aftercommit), [`sendFile()`](#sendfile), [`HttpError`](#httperror), [`createValidationError()`](#createvalidationerror) |
| [`@ditojs/server/node`](#ditojsservernode) | [`serve()`](#serve), [`startServices()`](#startservices), [`getClientAddress()`](#getclientaddress)                                                                                                                                                                                                                                                      |
| [`@ditojs/objection`](#ditojsobjection)    | [`createObjectionAdapter()`](#createobjectionadapter), [`defineModelController()`](#definemodelcontroller), [`defineListAction()`](#lists), [`defineFilter()`, `defineTextFilter()`, `defineDateRangeFilter()`](#filters), [`defineUploads()`](#defineuploads)                                                                                           |

The users of an API come from `@ditojs/auth`, see [Auth](./auth.md). The
[Controllers guide](../../guide/server/controllers.md) explains how to use all
of this.

## @ditojs/server

```js
import {
  createApi,
  createHono,
  defineAction,
  defineController,
  defineMixin
} from '@ditojs/server'
```

The HTTP core, built on [Hono](https://hono.dev). Its peer dependencies are
`hono` and `zod`.

## createHono()

```js
const hono = createHono(options?)
```

Creates the Hono app that routes the APIs with `hono.route(path, api)`. It
responds to errors and unknown paths with the JSON of
[`HttpError`](#httperror), and matches paths with a trailing slash like those
without one. Returns `Hono`.

| Option          | Type                              | Default | Description                                                                                                                                                                                                                                                                                                                                                       |
| --------------- | --------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `middleware`    | `MiddlewareHandler[]`             | `[]`    | Hono middleware that runs after forwarded headers are read, before Hono's standard middleware.                                                                                                                                                                                                                                                                    |
| `proxy`         | `boolean \| number`               | `false` | The number of trusted reverse proxies in front of the app, `true` for one. With it, the URL of requests is the public one of `X-Forwarded-Proto` and `X-Forwarded-Host`, and [`getClientAddress()`](#getclientaddress) reads `X-Forwarded-For`, which the [limits on passwords](../../guide/server/users.md#limits-on-passwords) need.                            |
| `secureHeaders` | `boolean \| object`               | `true`  | Hono's [`secureHeaders()`](https://hono.dev/docs/middleware/builtin/secure-headers).                                                                                                                                                                                                                                                                              |
| `cors`          | `boolean \| object`               | `false` | Hono's [`cors()`](https://hono.dev/docs/middleware/builtin/cors). It also exposes `Dito-Record-Version` and `Dito-Record-Graph`, which admins on another origin read, and adds `Dito-Record-Version` and `Dito-User`, which they send, to `allowHeaders`. With `credentials: true`, `origin` must list the allowed origins: `createHono()` throws for any origin. |
| `etag`          | `boolean \| object`               | `false` | Hono's [`etag()`](https://hono.dev/docs/middleware/builtin/etag). Keeps the CORS response headers on 304 responses, and an app's `retainedHeaders` add to them.                                                                                                                                                                                                   |
| `csrf`          | `boolean \| object`               | `true`  | Hono's [`csrf()`](https://hono.dev/docs/middleware/builtin/csrf). It only checks requests with an `Origin` header, which browsers send.                                                                                                                                                                                                                           |
| `bodyLimit`     | `boolean \| { maxSize, onError }` | `true`  | Hono's [`bodyLimit()`](https://hono.dev/docs/middleware/builtin/body-limit), with `maxSize` in bytes or as a string with a unit, such as `'5mb'`. Default: 1 MB. Larger bodies respond with 413. Multipart bodies, such as uploads, have no limit here.                                                                                                           |
| `logger`        | [`Logger`](#logger)               |         | Logs each request of the APIs, and each request that responds with 400 or above, with `info()`: `method`, `path`, `status`, `durationMs` and the `id` of the `user`. Each request gets a child of it with a `requestId`, as `logger` of its context, and sends that id in the `X-Request-Id` header of its response.                                              |
| `onError`       | [`ReportError`](#reporterror)     |         | Called with the errors outside of APIs that respond with 500 or above. Default: logs with `error()` of the request's `logger`, and without one with `console.error()`.                                                                                                                                                                                            |

For the options of Hono's middleware, `true` uses its defaults, `false` leaves
it out, and an object is passed on as its options. Forwarded headers are read
first, then `middleware`, `secureHeaders()`, `cors()`, `etag()`, `csrf()` and
`bodyLimit()` run in this order.

## createApi()

```js
const api = createApi({ controllers, users?, adapter?, normalizePaths?, onError? })
```

Turns controllers into a Hono app, for `hono.route('/api', api)`. Returns
`Hono<DitoEnv>`.

| Option           | Type                                                | Description                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `controllers`    | `ControllerDefinition[] \| Record<string, unknown>` | A list of [controllers](#definecontroller), or an object such as a module namespace, of which only the plain objects with a string `path` count. Required.                                                                                                                 |
| `users`          | `{ middleware?, getUser }`                          | The users of the API, such as the result of `createUsers()`, see [Auth](./auth.md). `middleware` is Hono middleware, one or a list, that runs first on every action. `getUser(c)` returns the signed-in [`User`](#user) of the request, or `null`; it may be asynchronous. |
| `adapter`        | [`ApiAdapter`](#apiadapter)                         | The database of the API, such as [`createObjectionAdapter()`](#createobjectionadapter). Derived automatically from the API's model controllers, or from `users` when there are none; pass it explicitly only for APIs without model controllers.                           |
| `normalizePaths` | `boolean`                                           | Hyphenates static path segments (`relatedBooks` → `related-books`), leaving parameters such as `:parentId` unchanged. Default: `true`. Pass `false` to keep paths as written.                                                                                              |
| `onError`        | [`ReportError`](#reporterror)                       | Called with each error that responds with 500 or above, with those of [other libraries](#httperror), and with the errors of [`afterCommit()`](#aftercommit) callbacks. Default: logs with `error()` of the request's `logger`, and without one with `console.error()`.     |

It throws for:

- Model controllers from different adapters, or a model controller whose
  adapter differs from an explicit `adapter` (mount a separate `createApi()`
  for each adapter).
- Actions without [`authorize`](#authorize) on themselves or a layer, naming
  all of them.
- Roles in `authorize` without `users`.
- `transacted: true` without `transact` of the adapter.
- Two actions with the same method and path.
- Invalid paths and keys, and actions without a handler.

For each request of an action, these run in order:

1. The middleware of `users`.
2. `connect()` of the adapter, which sets `c.var.database`, and `getUser()`,
   which sets `c.var.user`.
3. The check of [`authorize`](#authorize), unless it is `true`.
4. The validation of `query`, then of `data`.
5. For writes, the reading of the body into `c.var.data`.
6. The start of the transaction.
7. The middleware of the layers, then that of the action.
8. The handlers.

The middleware of an API only runs on its own actions. Paths that no action
matches go on to the routes of the app that follow.

### ApiAdapter

```ts
interface ApiAdapter {
  connect?: (c: DitoContext) => unknown | Promise<unknown>
  transact?: <T>(c: DitoContext, fn: () => Promise<T>) => Promise<T>
  toHttpError?: (context: ErrorContext) => HttpError | undefined
}
```

An API uses the parts that it finds.

| Key           | Description                                                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `connect`     | Returns the database handle of a request, set as `c.var.database`.                                                                                                                               |
| `transact`    | Runs `fn` in a transaction, with the transaction's handle as `c.var.database`, and rolls back when `fn` throws. Its type is exported as `Transact`. Without it, no action runs in a transaction. |
| `toHttpError` | Returns the [`HttpError`](#httperror) of a database error, or `undefined` for other errors. It gets the context of [`ReportError`](#reporterror).                                                |

## defineController()

```js
const controller = defineController(definition)
```

Returns the definition as it is, and only gives it its type,
`ControllerDefinition`.

| Key           | Type                         | Description                                                                                                                                                                              |
| ------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`        | `string`                     | The path below the API, such as `book-categories`. Required. It may hold parameters, such as `pages/:pageId/child-pages`, but not `:id`, and has no leading, trailing or double slashes. |
| `actions`     | [`Actions`](#actions)        | The actions, by their keys.                                                                                                                                                              |
| `mixins`      | `MixinDefinition[]`          | The [mixins](#definemixin) of the controller.                                                                                                                                            |
| `controllers` | `ControllerDefinition[]`     | Controllers below this one's path, such as `:orderId/lines`. They share nothing else with it.                                                                                            |
| `authorize`   | [`Authorize`](#authorize)    | [Setting](#action-options) of all actions.                                                                                                                                               |
| `transacted`  | `boolean`                    | [Setting](#action-options) of all actions.                                                                                                                                               |
| `middleware`  | `Middleware \| Middleware[]` | Hono middleware of all actions.                                                                                                                                                          |

## Actions

```ts
type Actions = { [key: string]: true | Handler | ActionObject }
```

The key of an action is `'<method>'` or `'<method> <path>'`, such as `'get'`,
`'post import'` or `'get :isbn/preview'`. The method is `get`, `post`, `put`,
`patch` or `delete`. The path is relative to the controller's path and uses
[Hono's syntax](https://hono.dev/docs/api/routing); its parameters are in
`params` of the [handler context](#handler-context). Other keys throw. `HEAD`
requests are answered by the `get` action, without a body.

Routes with static segments match before those with parameters with a
pattern, those before plain parameters, and wildcards and patterns that match
any text, such as `:path{.+}`, come last. This also holds across controllers.

| Value    | Description                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| function | The [handler](#handler) of the action.                                                                              |
| object   | The handler with its [options](#action-options). Without `handler`, it keeps the handler beneath and adds settings. |
| `true`   | Routes the handler of the same key in the layer beneath.                                                            |

### Action options

| Option       | Type                         | Description                                                                                                                                                                                                                       |
| ------------ | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handler`    | [`Handler`](#handler)        | The action.                                                                                                                                                                                                                       |
| `query`      | `z.ZodType`                  | The schema of the query, see [Parameters](#parameters).                                                                                                                                                                           |
| `data`       | `z.ZodType`                  | The schema of the JSON body, see [Parameters](#parameters).                                                                                                                                                                       |
| `authorize`  | [`Authorize`](#authorize)    | Who may call the action. Every action needs it, on itself or on a layer.                                                                                                                                                          |
| `transacted` | `boolean`                    | Whether the action runs in a transaction of the [adapter](#adapter). Default: `true` for `post`, `put`, `patch` and `delete`, `false` for `get`. The transaction commits when the request succeeds and rolls back when it throws. |
| `middleware` | `Middleware \| Middleware[]` | Hono middleware of this action only, such as caching. It runs after the authorization, the validation and the start of the transaction.                                                                                           |

`authorize`, `transacted` and `middleware` are the type `ActionSettings`,
which controllers and mixins take too. Other packages add settings to it:
[`@ditojs/objection`](#definemodelcontroller) adds `delta`.

A setting is taken from the last definition of the action that has it, else
from the last layer that has it, see [defineMixin()](#definemixin).
`middleware` isn't replaced: that of all layers runs, then that of all
definitions of the action.

### Parameters

With a `query` schema, the query is validated and `query` of the handler
context is its result. Query values arrive as strings, so they are first
converted to what the schema expects of each key:

| Schema                | Conversion                                                                |
| --------------------- | ------------------------------------------------------------------------- |
| number, integer       | `Number(value)`. Empty strings and other values stay strings.             |
| boolean               | `'true'` and `'1'` to `true`, `'false'` and `'0'` to `false`.             |
| date                  | `new Date(value)`, if valid.                                              |
| array of one of these | All values of a repeated key, each converted. A single value is one item. |

Optional, nullable and default values are looked through. The values of
unions, transforms and other schemas stay strings, and so do those of keys
that the schema doesn't describe. Repeated values of other keys stay an array,
for the schema to reject.

With a `data` schema, the JSON body is validated, and `data` is its result. An
empty body and a body without `Content-Type` are validated as `{}`.

Invalid requests respond with the error of
[`createValidationError()`](#createvalidationerror), with the type
`ParameterValidation` and the message `The query is not valid.`, or
`BodyValidation` and `The body is not valid.`.

### defineAction()

```js
const action = defineAction({ query?, data?, handler, ...settings })
```

Returns the [action object](#action-options) as it is, an `ActionDefinition`.
In TypeScript, it infers the types of `query` and `data` of the handler
context, and of `req.valid('query')` and `req.valid('json')`, from the
schemas.

### Handler

```ts
type Handler<
  Query = Record<string, any>,
  Data = any,
  Variables = {},
  Result = unknown
> = (context: HandlerContext<Query, Data, Variables, Result>) => unknown
```

| Result       | Response                                                                 |
| ------------ | ------------------------------------------------------------------------ |
| `undefined`  | 204 without a body, or the status of `status()`.                         |
| a `Response` | The response, with the headers of `header()` that it doesn't set itself. |
| other values | JSON, with the status and headers of the context. Default: 200.          |

### Handler context

`HandlerContext` is built for each request and each layer. It is
[Hono's context](https://hono.dev/docs/api/context), so handlers read `req`,
`header()`, `status()`, `json()`, `redirect()` and its other members from it,
and pass it to the functions that take Hono's context, such as
[`sendFile()`](#sendfile) and Hono's helpers for cookies. It adds these
members:

| Key        | Type                                | Description                                                                                                                                                                                                                                                     |
| ---------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`    | `object`                            | The result of the `query` schema, else the first value of each query parameter, as strings.                                                                                                                                                                     |
| `data`     | `any`                               | The result of the `data` schema, else the JSON body of a write: `{}` when it is empty or has no `Content-Type`, and `undefined` for other types, such as form data, which handlers read from `req`. Invalid JSON responds with 400. `get` actions have no data. |
| `params`   | `Record<string, string>`            | The parameters of the path, such as `id`.                                                                                                                                                                                                                       |
| `user`     | [`User`](#user) ` \| null`          | The signed-in user.                                                                                                                                                                                                                                             |
| `database` | `any`                               | The database handle of the request, from `connect()` of the [adapter](#adapter). During a transaction, the transaction's handle.                                                                                                                                |
| `action`   | `string`                            | The key of the action that runs, such as `post :id/publish`.                                                                                                                                                                                                    |
| `logger`   | [`Logger`](#logger) ` \| undefined` | The logger of the request, `undefined` without the `logger` of [`createHono()`](#createhono).                                                                                                                                                                   |
| `onError`  | [`ReportError`](#reporterror)       | The `onError` of the API, for errors that no response reports, such as those of work that outlives the request.                                                                                                                                                 |
| `next`     | `() => Promise<unknown>`            | Runs the handler of the same key in the layer beneath, and returns its result. That handler sees the changes that this one makes to its context. Without a handler beneath, it resolves to `undefined`. Model controllers of `@ditojs/drizzle` type it.         |

The context also has the other variables of `c.var` as members, such as those
that the middleware of the app sets, and reads them as they are at that
moment. Hono's members come before variables of the same name. Without `query`
and `next`, it is the `RequestContext` that the functions of
[`authorize`](#authorize) get.

What a handler sets on its context, such as `context.data`, stays with that
context and those of the layers beneath, and doesn't change the variables.
Each layer and each callback gets a context of its own, so state of a request
is kept by `req.raw`, or as a variable with `set()`, not by the context.
Spreading a context copies its fields and variables into a plain object,
without Hono's members.

## Authorize

```ts
type AuthorizeFunction<Variables = {}> = (
  context: RequestContext<any, any, Variables>
) => boolean | Promise<boolean>

type Authorize<Variables = {}> =
  | boolean
  | string
  | AuthorizeFunction<Variables>
  | readonly (string | AuthorizeFunction<Variables>)[]
```

| Value    | Authorized when                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `true`   | Always. It doesn't check for a user.                                                                                       |
| `false`  | Never. The action stays routed.                                                                                            |
| string   | The user has this role in `roles`.                                                                                         |
| array    | The user has any of its roles, or else any of its functions returns `true`. The functions only run if no role matches.     |
| function | It returns `true`. It gets the [`RequestContext`](#handler-context), and reads the id of a record action from `params.id`. |

Denied requests respond with 401 without a user, and with 403 with one. An
action without `authorize` at any level makes
[`createApi()`](#createapi) throw. See
[Authorization](../../guide/server/controllers.md#authorization) for examples.

### The type of user

`authorize` also types the `user` of handlers. It isn't `null` behind roles and
behind functions that are type guards for it:

```ts
const isCustomer = (
  context: Pick<RequestContext, 'user'>
): context is { user: Customer } => context.user?.type === 'customer'
```

In a list, each function has to be one. The `authorize` of an action replaces
that of its controller, for the type too. `user` keeps its `null`:

- Behind `true` and behind other functions. Asynchronous functions can't be type
  guards.
- In `defineAction()` without its own `authorize`, as TypeScript doesn't see that
  of the controller there.
- In controllers with `mixins`, in actions without their own `authorize`, as an
  action of a mixin can have one that lets anyone in.
- In mixins, in the `relations` of model controllers, and in model controllers of
  `@ditojs/objection`, except in `defineAction()` with its own `authorize`.

The types only see one controller. When another layer opens its action with
`authorize: true`, `user` can be `null` despite its type.

### isAuthorized()

```js
const isAllowed = await isAuthorized(context, authorize)
```

Checks an [`Authorize`](#authorize) value for the request of `context`, a
`RequestContext` or handler context. Returns `Promise<boolean>`.

## defineMixin()

```js
const mixin = defineMixin({ mixins?, actions?, ...settings })
```

Returns the definition as it is, with the type `MixinDefinition`: a controller
without `path` and `controllers`, for the `mixins` of controllers and of other
mixins.

The mixins of a controller and the controller itself are its layers. Mixins
come depth-first in the order of `mixins`, each after the mixins that it
lists, and the controller comes last. A mixin that is listed twice is one
layer, where it is first listed.

- The actions of all layers are routed. Handlers of the same key are chained,
  the one of the last layer outermost: each runs the one beneath with
  [`next()`](#handler-context).
- Settings come from the last layer that has them. A mixin with `actions`
  only counts for the keys of its own actions, a mixin without `actions` for
  all actions.
- The `middleware` of all layers runs on all actions, in the order of the
  layers.

## afterCommit()

```js
await afterCommit(fn)
```

Runs `fn` once the request succeeds, after its transaction commits and before
the response goes out, in the order of the calls. Requests that fail drop their
callbacks. Errors of `fn` go to `onError` of the API, and the request still
responds. Outside of the request of an API, and once its callbacks ran, `fn`
runs at once. Returns `Promise<void>`.

## sendFile()

```js
return sendFile(context, body, { filename?, type?, inline? })
```

Creates the response of a file. `body` is a string, a buffer, a `Blob`, a
`ReadableStream` or an async iterable of bytes, such as a Node `Readable`.
Returns `Response`.

| Option     | Type      | Description                                                                                            |
| ---------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `filename` | `string`  | The name of the file in `Content-Disposition`.                                                         |
| `type`     | `string`  | The `Content-Type`. Default: the type of the extension of `filename`, else `application/octet-stream`. |
| `inline`   | `boolean` | Shows the file in the browser, instead of downloading it.                                              |

The type `SendFileOptions` describes the options.

## HttpError

```js
throw new HttpError(status, message?)
throw new HttpError(status, { message?, type?, code?, errors?, ...data })
```

An error that responds with `status`. `HttpError` extends `Error`.

| Option    | Type      | Description                                                                                                             |
| --------- | --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `message` | `string`  | Default: the title of the status, such as `Not Found`.                                                                  |
| `type`    | `string`  | The kind of error, such as `ModelValidation`.                                                                           |
| `code`    | `string`  | A code for clients.                                                                                                     |
| `errors`  | `object`  | Validation errors by the path of the invalid value, such as `chapters/8/title`, each a list of `{ message, keyword? }`. |
| `cause`   | `unknown` | The error that caused this one, for the logs of the app. It is not sent.                                                |
| others    | `unknown` | More data of the body, kept in `data`.                                                                                  |

The properties `status`, `type`, `code`, `errors` and `data` hold these
values. `toJSON()` returns the body of the response:

```js
{ ...data, type, message, status, code, errors }
```

The APIs and the app of [`createHono()`](#createhono) respond to all errors
with such a body:

- An `HttpError` responds with its status.
- Errors that [`toHttpError()`](#adapter) of the adapter converts respond as
  the result.
- Other errors with a numeric `status` from 400 to 599, such as Hono's
  `HTTPException` and those of `http-errors`, respond with that status. Their
  message is sent if `expose` is `true`, by default below 500, and their
  `data` is sent if `expose` is `true`.
- All other errors respond with 500 and `Internal Server Error`.

Errors with a status of 500 or above also go to `onError`, and so do those of
other libraries with a `status` below it but without `expose`, such as the 404
of a request to another service. Error responses keep the headers set before
the error, such as cookies and those of `cors()`, but not those that describe
data: `Content-*` except `Content-Security-Policy`, `ETag`, `Cache-Control` and
`Location`.

### createValidationError()

```js
throw createValidationError(issues, { message?, type?, status?, cause? })
```

Creates the [`HttpError`](#httperror) of the issues of a query, a body or
the data of a model, with `errors` keyed by the path of each issue, joined by
`/`, and by `''` for the value itself. Returns `HttpError`.

An issue is a `ValidationIssue`, as Zod reports it:

| Key       | Type            | Description                             |
| --------- | --------------- | --------------------------------------- |
| `message` | `string`        | The message of the error.               |
| `path`    | `PropertyKey[]` | The path of the invalid value.          |
| `code`    | `string`        | The `keyword` of the error in `errors`. |

The options are the type `CreateValidationErrorOptions`:

| Option    | Type      | Default                  |
| --------- | --------- | ------------------------ |
| `message` | `string`  | `The data is not valid.` |
| `type`    | `string`  | `ModelValidation`        |
| `status`  | `number`  | `400`                    |
| `cause`   | `unknown` |                          |

## Types

Besides the types described above, `@ditojs/server` exports these:

### User

```ts
interface User {
  id: number | string
  roles?: string[] | null
}
```

The signed-in user of a request, such as the model of
[`createUsers()`](./auth.md). A user without `roles` has none. Apps type their
own users through [`DitoVariables`](#ditovariables).

### ReportError

```ts
type ReportError = (context: ErrorContext) => void | Promise<void>
```

The type of `onError`. Its context is Hono's context with `error`, `params`
and the variables of the request, such as `logger` and `user`. Errors outside
of an API have none of its variables. Values that are thrown without being an
`Error` are wrapped in one, as its `cause`.

### Logger

```ts
interface Logger {
  child: (bindings: Record<string, unknown>) => Logger
  trace: Log
  debug: Log
  info: Log
  warn: Log
  error: Log
}

type Log = {
  (data: object, message?: string): void
  (message: string): void
}
```

The type of `logger`, with the methods of [Pino](https://getpino.io/)'s
loggers that handlers and Dito.js call. The logger of the application fits
it.

### Middleware

```ts
type Middleware<Variables = {}> = (
  c: MiddlewareContext<Variables>,
  next: Next
) => Promise<Response | void>
```

Hono-compatible middleware, `(c, next) => …`. It reads Dito.js' variables from
`c.var`, and its `c.get()` and `c.set()` also accept the controller's
`Variables` (such as `ModelVariables` in model controllers). Standard Hono
middleware passes too.

### DitoVariables

The variables of each request on Hono's context, `c.var`: `user`, `database`,
`action`, `data` and `onError`, as in the [handler context](#handler-context).
`data` is set after the validation, so the middleware of actions and layers
can read and replace it. `DitoEnv` is the environment of Hono with these
variables, `{ Variables: DitoVariables }`. Controller-specific variables are
passed as the `<Variables = {}>` type argument to `defineMixin()`,
`defineAction()`, `MixinDefinition`, `ControllerDefinition`, `ActionDefinition`,
`Actions`, `Handler`, `Authorize`, `RequestContext`, `HandlerContext`, and
`Middleware` (for example, [`ModelVariables` and `RelationVariables`](#queries-of-actions)
in `@ditojs/objection`).

`database` is `any`, as its type depends on the adapter, and `user` a
[`User`](#user). Apps set both for all their controllers and actions, e.g. to the
`Database` that `@ditojs/drizzle` types from `Register`, and to what `find` of
`createUsers()` loads:

```ts
import type { Database, RecordOf } from '@ditojs/drizzle'

declare module '@ditojs/server' {
  interface DitoVariables {
    database: Database
    user: RecordOf<typeof Admin, 'session'> | null
  }
}
```

Apps with several kinds of users name them all, as in `Admin | Customer | null`,
those without roles with `roles?: undefined`. Handlers get `user` without the
`null` where [`authorize`](#the-type-of-user) guarantees one.

### DitoContext

```ts
type DitoContext<Query = any, Data = any> = Context<
  DitoEnv,
  any,
  { out: { query: Query; json: Data } }
>
```

Hono's context of a request, as middleware gets it. `c.req.valid('query')` and
`c.req.valid('json')` have the types of the action's schemas.

### RequestContext

What callbacks such as the functions of `authorize` get for each request:
Hono's context, with the variables of `c.var` and `params` as its members.
[`HandlerContext`](#handler-context) extends it.

### Service

```ts
interface Service {
  start?: () => void | Promise<void>
  stop?: () => void | Promise<void>
}
```

What runs next to the server, for the `services` of [`serve()`](#serve), such
as the [`Application`](application.md), a mailer or a scheduler. `stop()` ends
once its work is done, as the database may close right after it.

## @ditojs/server/node

```js
import { serve, startServices, getClientAddress } from '@ditojs/server/node'
```

Needs `@hono/node-server`, an optional peer dependency of `@ditojs/server`.

## serve()

```js
const { server, close } = await serve(hono, options?)
```

Serves a Hono app with Node's HTTP server. It starts the services, then
listens, and resolves once the server listens. On `SIGINT` and `SIGTERM`, it
closes and then exits the process.

| Option         | Type                    | Description                                                                                                                                    |
| -------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`         | `number \| string`      | The port to listen on. Default: any free port, see `server.address()`.                                                                         |
| `host`         | `string`                | The address to listen on. Default: all addresses.                                                                                              |
| `closeTimeout` | `number \| string`      | The time that `close()` may take before it fails, in milliseconds or as a duration such as `'10s'`. Default: `0`, which waits without a limit. |
| `services`     | [`Service[]`](#service) | Started in this order before the server listens, and stopped in reverse order after it has stopped, or when the start fails.                   |

Returns `Promise<{ server, close }>`: `server` is Node's server, and `close()`
stops it, waits for its open requests, then stops the services. It resolves
once all have stopped, and rejects when the timeout is reached or services
fail to stop.

## startServices()

```js
const stopServices = await startServices(services)
```

Starts the [services](#service) in order, as `serve()` does, for servers of
your own. When one fails to start, it stops those before it and throws.
Returns `Promise<() => Promise<void>>`: the function stops the services in
reverse order, and throws an `AggregateError` when some fail to stop.

## getClientAddress()

```js
const address = getClientAddress(context)
```

Returns the address of the client: the one of `X-Forwarded-For` with the
`proxy` option of [`createHono()`](#createhono), without a port, else the one of
the socket. Returns `string | undefined`.

## @ditojs/objection

```js
import {
  createObjectionAdapter,
  defineDateRangeFilter,
  defineFilter,
  defineListAction,
  defineModelController,
  defineTextFilter,
  defineUploads
} from '@ditojs/objection'
```

Runs the [models](model.md) of an [`Application`](application.md) on
`@ditojs/server`. It exports the types of its definitions too:
`ModelControllerDefinition`, `RelationDefinition`, `UploadDefinition`,
`ModelVariables`, `RelationVariables`, `ListOptions`, `RecordOptions`, and
`Filter` with the `FilterWhere` of its `where` function.

## createObjectionAdapter()

```js
const adapter = createObjectionAdapter(options?)
```

Creates the [`adapter`](#adapter) for Objection models, with its knex, formats
and asset records, see [Adapter](adapter.md) for its options and methods. Pass
it in `new Application({ adapters: { ... } })`; [`createApi()`](#createapi)
and [`createUsers()`](./auth.md#createusers) derive it from the models.

| Part          | Description                                                                                                                                                                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connect`     | Sets `database` to `adapter.knex`, for `Model.query(database)`.                                                                                                                                                                                                                          |
| `transact`    | Runs transacted actions in a transaction of `adapter.knex`, and sets `database` to it. Code that runs deeper also finds it as `app.requestLocals.transaction`.                                                                                                                           |
| `toHttpError` | Converts the errors of the database to responses with their status and data, such as 409 for violated constraints. Errors that aren't exposed keep their message from clients. `@ditojs/server` converts the [`ResponseError`](errors.md#responseerror) classes of `@ditojs/app` itself. |

## defineModelController()

```js
const controller = defineModelController(definition)
```

Creates the controller of a model. Returns `ControllerDefinition`. The
definition, `ModelControllerDefinition`, takes the keys of
[`defineController()`](#definecontroller) and these:

| Key         | Type                                              | Default          | Description                                                                                                                                                                                                                                                                                                                                                               |
| ----------- | ------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`     | `typeof Model`                                    |                  | The [model](model.md). Required.                                                                                                                                                                                                                                                                                                                                          |
| `find`      | `Shape \| string \| (context) => Shape \| string` |                  | [What all actions find and load](#shapes), as data or by the request. Record actions respond with 404 for the records that its `where` leaves out, and saves that leave their record outside of it respond with 404 and roll back.                                                                                                                                        |
| `filters`   | `Record<string, Filter>`                          |                  | The [filters](#filters) that the `filter` query parameter may use: schemas, or the results of `defineFilter()`, `defineTextFilter()` and `defineDateRangeFilter()`.                                                                                                                                                                                                       |
| `maxRows`   | `number`                                          | `1000`           | The most rows that a list answers. Longer lists respond with 400 and need a `range` within it. `Infinity` lifts the limit.                                                                                                                                                                                                                                                |
| `graph`     | `boolean \| { related: string[] }`                | `false`          | `post` and `patch :id` also save the records in the body that the record owns or links to, with the [graph methods](query-builder.md#graph-methods). `related` names the other relations that they save, as paths such as `'sets.cuts'`, see [Saving related records](../../guide/server/controllers.md#saving-related-records). Throws for unknown and owned relations.  |
| `delta`     | `boolean`                                         |                  | Whether `patch :id` takes [deltas](#deltas), if the model has a version. An action setting: `'patch :id': { delta: false }` turns it off for a handler that reads the whole record.                                                                                                                                                                                       |
| `resolveId` | `(context) => unknown`                            | `({ id }) => id` | Resolves the id of a record action before it is validated, for aliases such as `self`. It gets the `RequestContext` with `id` as sent and `model`, and may be asynchronous. Mixins can set it too: the last layer that has it resolves the ids.                                                                                                                           |
| `relations` | `Record<string, RelationDefinition>`              |                  | Routes the related records of each record, see [Relations](#relations).                                                                                                                                                                                                                                                                                                   |
| `uploads`   | `boolean \| Record<string, boolean \| object>`    | `false`          | Routes upload actions for the model's [`assets`](model.md#static-assets): `true` for all of them, or an object with the same keys as `model.assets` (data paths, wildcards included) mapping to `true` or overrides of `maxSize`, `extensions`, `maxFiles` and `authorize`. Throws before [`createObjectionAdapter()`](#createobjectionadapter) has registered the model. |

### Default actions

These keys have default handlers. Each is routed when `actions` of the
controller or of one of its mixins lists it. `true` routes the default
handler, an object without `handler` adds settings to it, and a handler wraps
it and runs it with `next()`.

| Key          | Default handler                                                                             | Response                                           |
| ------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `get`        | Lists the records with [`fetchRecords()`](#lists).                                          | The records, or `{ total, results }` with `range`. |
| `post`       | Inserts the record of the body, with `insertAndFetch()` or `insertGraphAndFetch()`.         | 201, the record, and its URL in `Location`.        |
| `get :id`    | Finds the record with [`fetchRecord()`](#record-actions).                                   | The record.                                        |
| `patch :id`  | Patches the record with the body, with `patchAndFetchById()` or `patchGraphAndFetchById()`. | The record.                                        |
| `delete :id` | Deletes the record that `find` finds.                                                       | `{ count }`.                                       |

Records that aren't found respond with 404. Bodies of `post` and `patch :id`
that aren't objects respond with 400 and the type `BodyValidation`.

With `get :id`, controllers also route `get :id/record-version`, see
[Record versions](#record-versions). This key is reserved.

Changes of the passwords and usernames of existing users need confirmed
access, also in the graphs of other models, see [Auth](./auth.md).

### Queries of actions

The model controller adds `model` and `createQuery()` (part of
`ModelVariables`, alongside `fetchRecords`, `id`, and `fetchRecord`; relation
controllers use `RelationVariables`, which adds `parentId`) to the
[handler context](#handler-context) of its actions and to `c.var`, and `model`
also to the context of the functions of `authorize` and `resolveId`:

```ts
model: typeof Model
createQuery: () => QueryBuilder
```

Each call returns a new query of the model with the `find` of the controller,
in the transaction of the action, and in [relations](#relations) for the
records of the parent. It leaves out the query parameters of the request,
which `fetchRecords()` applies.

### Shapes

`find` of a controller, of its relations and of its actions is a shape, the
name of one of the [`shapes`](model.md#static-shapes) of the model, or a
function of the [handler context](#handler-context) that returns either. Their
types are `Shape` and `Find`, and `Where` for the conditions:

| Key          | Type                                      | Description                                                                                                                     |
| ------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `properties` | `Record<string, true>`                    | The properties to load. All without it.                                                                                         |
| `with`       | `Record<string, Shape \| string \| true>` | The relations to load, each with its own shape, or the name of a shape of its model. `true` loads all properties, as `{}` does. |
| `where`      | `object`                                  | The conditions by property, see below.                                                                                          |
| `orderBy`    | `Record<string, 'asc' \| 'desc'>`         | The properties to sort by, in their order.                                                                                      |
| `modify`     | `(query: QueryBuilder) => void`           | Changes the query of Objection after the rest is applied, for what the data can't say.                                          |

Other keys throw. In `where`, a value compares for equality, and an object
by its operators, which all have to hold:

| Operator                               | Operand           |
| -------------------------------------- | ----------------- |
| `eq`, `ne`, `gt`, `gte`, `lt`, `lte`   | A value.          |
| `in`, `notIn`                          | A list of values. |
| `like`, `notLike`, `ilike`, `notIlike` | A pattern.        |
| `isNull`, `isNotNull`                  | `true`.           |

`AND` and `OR` take a list of conditions, `NOT` takes one. Operands of `null`
or `undefined` throw.

An action's `find` is used as it is, within the `where` of the controller's:
the conditions of both hold, and the action doesn't take over the controller's
`properties`, `with`, `orderBy` or `modify`. Without a `find`, an action takes
the controller's. So restrict which records a controller finds in `where`, or in
`authorize`, and use `modify` for what the records select and load.

### Lists

The model controller also adds `fetchRecords()`:

```ts
type ListOptions = Find | { find?: Find; maxRows?: number }

fetchRecords: (options?: ListOptions) => Promise
```

It loads the list that the request asks for, through the `find` of the
controller, or the given one within its `where`. `maxRows` replaces the one of the
controller. It reads three query parameters, with all values of repeated
ones, and responds with 400 for others:

| Parameter | Value                                | Effect                                                                                                |
| --------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `filter`  | `name:arguments`                     | Applies the [filters](../../guide/server/controllers.md#filters) of `filters`.                        |
| `order`   | `property [asc\|desc] [first\|last]` | Sorts by a property that clients see, with `null` values first or last. Replaces `orderBy` of `find`. |
| `range`   | `from,to`                            | The rows from `from` to `to`, counted from 0, as `{ total, results }`.                                |

The parameters of an action's own `query` schema are left out, for its
handler.

```js
const handler = defineListAction(options)
```

`defineListAction()` declares an action that responds with
`fetchRecords(options)`. Returns `Handler`.

### Filters

```js
const filter = defineFilter({ schema, where })
const filter = defineTextFilter(properties?)
const filter = defineDateRangeFilter(property?)
```

`filters` maps the names of `filter=name:arguments` to a
[Zod](https://zod.dev) schema, which compares the property of the name, or to
a `Filter` of these functions. See
[Filters](../../guide/server/controllers.md#filters) for the arguments.

| Function                           | Description                                                                                                                                                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineFilter({ schema, where })`  | Validates the arguments with `schema`, and passes the result to `where`, a `FilterWhere`. It gets the `RequestContext` with `value` and `name`, and returns the values of properties or a function that adds to the query, or nothing to skip the filter. It may be asynchronous. |
| `defineTextFilter(properties?)`    | The admin's `text` filter: `"text"`, or `"operator","text"` with `contains` (the default), `equals`, `starts-with` or `ends-with`, matching `%` and `_` literally and ignoring case. Matches the property of its name, or any of `properties`.                                    |
| `defineDateRangeFilter(property?)` | The admin's `date-range` filter: `"from","to"`, ISO dates of which either may be empty. Compares the property of its name, or `property`.                                                                                                                                         |

### Record actions

Actions whose path starts with `:id` address a record. The model controller
adds these to their [handler context](#handler-context) and to `c.var`:

| Key           | Type                           | Description                                                                                                                                                                                                              |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`          | the type of the model's id     | The id of the path, after `resolveId`, converted to the type of the model's id. Invalid ids respond with 400 and the type `ModelValidation`.                                                                             |
| `fetchRecord` | `(options?) => Promise<Model>` | Loads the record through the `find` of the controller, or responds with 404. Each call reads it again. It takes a `find` of its own, directly or as `{ find }`. Functions of `authorize` get `id` and `fetchRecord` too. |
| `parentId`    | the type of the parent's id    | In the actions of [relations](#relations): the id of the parent.                                                                                                                                                         |

### Record versions

For models with a [`version`](model.md#static-properties) property:

- Default actions other than `get`, and custom record write actions, send the
  version of the record that they return in the `Dito-Record-Version` header.
  Clients treat it as opaque.
- A `patch :id`, `delete :id` or custom record write action with this header
  locks the record, if the action is transacted, and responds with 412 if the
  version differs. `patch :id` then writes the next version, also when only
  relations change.
- `get :id/record-version` responds with 204 and the header, with the
  authorization of `get :id`. Models without a version respond with 404
  instead.

See [Stale saves](../../guide/server/controllers.md#stale-saves).

### Deltas

With `delta` and a version, the default actions that send the version also
send the `Dito-Record-Graph` header: the relations that the record holds as
JSON, like `{ "chapters": { "pages": {} } }`, or `{}` without `graph`. A
`patch :id` then takes a body with `'#delta': true` at its root:

| Request                                                      | Response                                |
| ------------------------------------------------------------ | --------------------------------------- |
| A delta with `Dito-Record-Version`.                          | The patched record.                     |
| A delta without other keys.                                  | The record, with its version unchanged. |
| A delta without `Dito-Record-Version`.                       | 428.                                    |
| `'#delta'` on actions that don't take deltas, or not `true`. | 400.                                    |

See [Deltas](../../guide/server/controllers.md#deltas) for what a delta holds.

### Relations

```js
relations: {
  [name]: RelationDefinition
}
```

Routes the records of the to-many relation `name` at `<path>/:parentId/<name>`,
hyphenated by [`createApi()`](#createapi) unless `normalizePaths: false` is set.
A `RelationDefinition` takes the keys of `defineModelController()` except
`model`, `path`, `relations` and `uploads`, and is a model controller of the
related model, with the same [default actions](#default-actions).

- Without their own, relations use the `graph`, `delta` and `transacted` of
  their controller, but not its `find` nor the names in `graph.related`.
- All actions only find the related records of the parent. The `where` of
  the `find` of its controller has to find the parent, else they respond with 404.
- Relations with `owner: true` insert and delete their records. In the
  others, `post` links the existing record with the `id` of the body, along
  with the extra columns of the join table, and `delete :id` unlinks it.
- Each action needs the [authorization](#authorize) of the parent's `get :id`,
  and its own, if the relation sets one. Actions other than `get` without
  their own also need that of the parent's `patch :id`. Relations don't use
  the `authorize` of their controller otherwise. Functions of the parent's
  `authorize` get the id of the parent as `params.id`.

`defineModelController()` throws for unknown relations, for relations that
hold a single record, when the parent's `get :id` has no `authorize`, and when
the model isn't set up yet: define controllers with `relations` after
[`app.setup()`](application.md#setup).

## defineUploads()

```js
const mixin = defineUploads(adapter, uploads)
```

Creates a [mixin](#definemixin) with the actions that store the files of
upload fields in the [storages](storage.md) of the application of `adapter`,
for controllers without a model (model controllers use `uploads` instead).
`uploads` are keyed by data path, as the [`assets`](model.md#static-assets) of
models. Returns `MixinDefinition`.

Each data path adds the action `post upload/<path>`, with static segments
hyphenated by [`createApi()`](#createapi) unless `normalizePaths: false` is set.
The wildcard `*` matches one token of the path and `**` any number, such as the
indices of `chapters/*/image`.

An `UploadDefinition` takes these keys:

| Key                | Type                      | Description                                                                                        |
| ------------------ | ------------------------- | -------------------------------------------------------------------------------------------------- |
| `storage`          | `string`                  | The name of the storage. Required. Unknown names throw.                                            |
| `authorize`        | [`Authorize`](#authorize) | Who may upload. Default: the setting of the controller.                                            |
| `maxFiles`         | `number`                  | The most files of one request. Default: `100`.                                                     |
| `readDimensions`   | `boolean`                 | Reads the width and height of images.                                                              |
| `readColorProfile` | `boolean`                 | Reads `profile`, the color space of the ICC profile that JPEG and PNG images embed.                |
| `maxSize`          | `string \| number`        | As in the model's [`assets`](model.md#static-assets): the largest size of a file, also of uploads. |
| `extensions`       | `string \| string[]`      | As in the model's [`assets`](model.md#static-assets): the allowed file extensions.                 |

The actions take `multipart/form-data`, with the files in fields named by
their data path, and respond with the list of their
[file objects](storage.md#assetfileobject), which records then hold in their
data. Files of other fields are left out.

| Request                                               | Response |
| ----------------------------------------------------- | -------- |
| Not `multipart/form-data`.                            | 415.     |
| A file without one of the `extensions`.               | 415.     |
| A file over `maxSize`, or more files than `maxFiles`. | 413.     |
| Fields other than files.                              | 400.     |

The actions are not transacted, and need the Node server of
[`serve()`](#serve).
