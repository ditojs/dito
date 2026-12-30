import type { z } from 'zod'
import type { Context, ContextVariableMap, Next } from 'hono'
import type { HttpError } from './errors.ts'

// A controller is a plain object with one map of `actions`, keyed
// `'verb path'`, such as `get`, `get :id` or `post :id/publish`. A path that
// starts with `:id` is a record action. Paths use Hono's syntax. A handler gets
// one object, its context: Hono's context, with Dito's variables and the
// handler beneath as `next`. Middleware reads the variables from `c.var`.

export type Verb = 'get' | 'post' | 'put' | 'patch' | 'delete'

type ActionKey = Verb | `${Verb} ${string}`

// The signed-in user of a request, such as the entity of `@ditojs/auth`. A user
// without `roles` has none.
export interface User {
  id: number | string
  roles?: string[] | null
}

// The variables that adapters and apps type by augmenting `DitoVariables`, such
// as `@ditojs/objection`. Properties of `DitoVariables` itself couldn't change
// their types.
interface DefaultVariables {
  // The signed-in user, or null.
  user: User | null
  // The database handle of the request, from `connect()` of the API's
  // adapter, such as the knex instance. During a transaction, the
  // transaction's handle.
  database: any
  // The logger of the request, which adds the id of the request to what it
  // logs. Undefined without the `logger` of `createHono()`.
  logger: Logger | undefined
}

type Log = {
  (data: object, message?: string): void
  (message: string): void
}

// The logger of `createHono()`, with the methods of pino's loggers that
// handlers and Dito call.
export interface Logger {
  child: (bindings: Record<string, unknown>) => Logger
  trace: Log
  debug: Log
  info: Log
  warn: Log
  error: Log
}

// The variables of each request on Hono's context. Dito sets these, and its
// packages add their own by augmenting this interface.
export interface DitoVariables extends DefaultVariables {
  // The `onError` of the API, for errors that no response reports, such as
  // those of work that outlives the request.
  onError: ReportError
  // The key of the action that runs, such as `get` or `post :id/publish`.
  action: string
  // The result of the `data` schema, else the JSON body of a write: `{}` when
  // it is empty, and undefined for other types, such as form data, which
  // handlers read from `req`. Invalid JSON responds with 400. Dito sets it
  // after the validation, so the middleware of actions and layers can read and
  // replace it. Reads have no data.
  data: any
}

export interface DitoEnv {
  Variables: DitoVariables
}

// Hono's context of a Dito request, as middleware gets it. In an action,
// `c.req.valid('query')` and `c.req.valid('json')` have the types of its
// schemas.
export type DitoContext<Query = any, Data = any> = Context<
  DitoEnv,
  any,
  { out: { query: Query; json: Data } }
>

// The keys of the controller's variables, which replace global ones of the
// same name. Variables of any name replace none:
type VariableKeys<Variables> = string extends keyof Variables
  ? never
  : keyof Variables

// What callbacks get for each request: Hono's context, with the variables of
// the request as its members, also those of the app. Hono's members come
// before variables of the same name. Callbacks with more arguments extend it.
// An intersection, as functions for Hono's context take no interface of it.
// `Variables` are those of the controller's own context, such as the `model`
// of model controllers.
export type RequestContext<
  Query = any,
  Data = any,
  Variables = {}
> = DitoContext<Query, Data> &
  Omit<ContextVariableMap & DitoVariables, 'data' | VariableKeys<Variables>> &
  Variables & {
    data: Data
    // The parameters of the path, such as `id`.
    params: Record<string, string>
  }

// The context of a handler, built for each request and each layer. `Result` is
// what the handler beneath returns.
export type HandlerContext<
  Query = Record<string, any>,
  Data = any,
  Variables = {},
  Result = unknown
> = RequestContext<Query, Data, Variables> & {
  // The result of the `query` schema, else the first value of each
  // parameter.
  query: Query
  // Runs the handler of the same key in the layer beneath, and returns its
  // result. That handler sees the changes that this one makes to its context.
  next: () => Promise<Result>
}

// Hono's context, with the variables of the controller's own context in
// `c.var`, `c.get()` and `c.set()`, see `RequestContext`:
export type MiddlewareContext<Variables = {}> = DitoContext & {
  readonly var: Omit<
    ContextVariableMap & DitoVariables,
    VariableKeys<Variables>
  > &
    Variables
  get: <Key extends keyof Variables>(key: Key) => Variables[Key]
  set: <Key extends keyof Variables>(key: Key, value: Variables[Key]) => void
}

// Hono middleware, the only callback with the arguments `(c, next)`. It reads
// Dito's variables from `c.var`.
export type Middleware<Variables = {}> = (
  c: MiddlewareContext<Variables>,
  next: Next
) => Promise<Response | void>

type AuthorizeFunction<Variables> = (
  context: RequestContext<any, any, Variables>
) => boolean | Promise<boolean>

// `true` lets anyone in, and `false` nobody. Roles grant access if the user has
// any of them. A function reads the id of a record action from `params.id`. In
// a list, any role or function grants access, and the functions only run if no
// role does.
export type Authorize<Variables = {}> =
  | boolean
  | string
  | AuthorizeFunction<Variables>
  | (string | AuthorizeFunction<Variables>)[]

// A handler returns data, which Dito sends as JSON, or a `Response`.
export type Handler<
  Query = Record<string, any>,
  Data = any,
  Variables = {},
  Result = unknown
> = (context: HandlerContext<Query, Data, Variables, Result>) => unknown

type Output<S, Default> = S extends z.ZodType ? z.output<S> : Default

// The settings of actions, controllers and mixins.
export interface ActionSettings {
  // Every action needs it, on itself or on a layer.
  authorize?: Authorize
  // Middleware of this action only, such as caching. It runs after the
  // authorization, the validation and the start of the transaction.
  middleware?: Middleware | Middleware[]
  // Writes run in a transaction unless this is false, for actions that run
  // their own. Reads run in one if this is true.
  transacted?: boolean
}

// An action with schemas, from `defineAction()`, which types `query` and `data`
// of the handler's context from them.
export interface ActionDefinition<
  Q extends z.ZodType | undefined = undefined,
  D extends z.ZodType | undefined = undefined,
  Variables = {}
> extends Omit<ActionSettings, 'authorize' | 'middleware'> {
  authorize?: Authorize<Variables>
  // `NoInfer` keeps middleware that knows no variables from removing them:
  middleware?: Middleware<NoInfer<Variables>> | Middleware<NoInfer<Variables>>[]
  query?: Q
  // The schema of the JSON body.
  data?: D
  handler: Handler<Output<Q, Record<string, string>>, Output<D, any>, Variables>
}

// `true` routes the handler of the same key in the layer beneath. A function
// is the handler. An object without `handler` keeps the handler beneath and
// adds settings.
type ActionValue<
  Variables,
  PlainHandler = Handler<Record<string, string>, any, Variables>,
  ObjectHandler = Handler<any, any, Variables>
> =
  | true
  | PlainHandler
  | (Omit<ActionSettings, 'authorize' | 'middleware'> & {
      authorize?: Authorize<Variables>
      middleware?: Middleware<Variables> | Middleware<Variables>[]
      query?: z.ZodType
      data?: z.ZodType
      handler?: ObjectHandler
    })

export type Actions<Variables = {}> = {
  [key in ActionKey]?: ActionValue<Variables>
}

// The default actions of model controllers, by what they return.
interface DefaultResults {
  'get': unknown
  'post': unknown
  'get :id': unknown
  'patch :id': unknown
  'delete :id': unknown
}

// NOTE: Keys such as `get :id` also match the pattern of the other actions, so
// TypeScript compares the handlers of both. Those of methods are compared
// loosely, which lets the types of `next()` differ.
type LooseHandler<Query, Variables> = {
  handle(context: HandlerContext<Query, any, Variables>): unknown
}['handle']

// The actions of model controllers whose adapter knows what `next()` returns in
// the default ones.
export type ModelActions<Variables, Results extends DefaultResults> = {
  [key in keyof DefaultResults]?: ActionValue<
    Variables,
    Handler<Record<string, string>, any, Variables, Results[key]>,
    Handler<any, any, Variables, Results[key]>
  >
} & {
  [key in Exclude<ActionKey, keyof DefaultResults>]?: ActionValue<
    Variables,
    LooseHandler<Record<string, string>, Variables>,
    LooseHandler<any, Variables>
  >
}

// A reusable part of a controller: a controller without `path`. `Variables`
// are those of the controller's own context, see `RequestContext`.
export interface MixinDefinition<Variables = {}>
  extends Omit<ActionSettings, 'authorize' | 'middleware'> {
  authorize?: Authorize<Variables>
  middleware?: Middleware<Variables> | Middleware<Variables>[]
  mixins?: MixinDefinition<Variables>[]
  actions?: Actions<Variables>
  // In model controllers: resolves the id of a record action before it is
  // validated, for aliases such as `self`. It gets the id as sent. The last
  // layer that has it resolves the ids.
  resolveId?: (
    context: RequestContext<any, any, Omit<Variables, 'id'> & { id: string }>
  ) => unknown
}

export interface ControllerDefinition<Variables = {}>
  extends MixinDefinition<Variables> {
  // The path below the API, such as `book-categories`. It may hold
  // parameters, such as `pages/:pageId/child-pages`, but not `:id`.
  path: string
  // Controllers below this one's path, such as `:orderId/lines`. They share
  // nothing else with it.
  controllers?: ControllerDefinition<any>[]
}

// Runs `fn` in a transaction, with the transaction's handle as
// `c.var.database`, and rolls back when `fn` throws.
export type Transact = <T>(
  c: DitoContext,
  fn: () => Promise<T>
) => Promise<T>

// The database of an app, such as `createObjectionAdapter()`. An API uses
// the parts that it finds.
export interface ApiAdapter {
  // The database handle of a request, as `c.var.database`.
  connect?: (
    c: DitoContext
  ) => DitoVariables['database'] | Promise<DitoVariables['database']>
  // Runs the actions that need a transaction. Without it, none runs in one,
  // and `createApi()` throws for actions with `transacted: true`.
  transact?: Transact
  // The `HttpError` of a database error, or undefined for other errors.
  toHttpError?: (context: ErrorContext) => HttpError | undefined
}

// Runs next to the server, such as a mailer or a scheduler. `stop()` ends once
// its work is done, as the database may close right after it.
export interface Service {
  start?: () => void | Promise<void>
  stop?: () => void | Promise<void>
}

// The context of an error. Errors outside of an API have no variables of it.
export type ErrorContext = DitoContext &
  Partial<ContextVariableMap & DitoVariables> & {
    error: Error
    params: Record<string, string>
  }

// Called with each error with a status of 500 or above, and with those of other
// libraries, for the app's logs.
export type ReportError = (context: ErrorContext) => void | Promise<void>

export interface CreateApiOptions {
  // A list, or an object such as a module namespace, of which only the plain
  // objects with a string `path` count.
  controllers: ControllerDefinition<any>[] | Record<string, unknown>
  // The users of the API, such as the result of `createUsers()`.
  users?: {
    // Hono middleware that runs first on every action, to load a session.
    middleware?: Middleware | Middleware[]
    // The signed-in user of the request, or null.
    getUser: (c: DitoContext) => User | null | Promise<User | null>
  }
  adapter?: ApiAdapter
  // Hyphenates static path segments (`relatedBooks` -> `related-books`), on by
  // default. Pass `false` to keep the paths as written.
  normalizePaths?: boolean
  // By default, logs with `console.error()`.
  onError?: ReportError
}
