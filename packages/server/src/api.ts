import { Hono, type Context } from 'hono'
import { contextStorage, tryGetContext } from 'hono/context-storage'
import type { z } from 'zod'
import {
  asArray,
  hyphenate,
  isArray,
  isBoolean,
  isFunction,
  isPlainObject,
  isString
} from '@ditojs/utils'
import {
  getControllerAdapter,
  resolveController,
  type ResolvedAction
} from './compose.ts'
import { createRequestContext } from './context.ts'
import { convertQuery } from './query.ts'
import {
  HttpError,
  bodyValidation,
  createValidationError,
  createErrorHandler,
  wrapThrownValues,
  logError,
  toError,
  queryValidation
} from './errors.ts'
import { userHeader } from './hono.ts'
import type {
  ApiAdapter,
  ControllerDefinition,
  CreateApiOptions,
  Authorize,
  DitoContext,
  DitoEnv,
  Middleware,
  RequestContext,
  Transact
} from './types.ts'

// A request runs the middleware of `users`, sets `c.var.database` and
// `c.var.user`, then runs the middleware of its action, and last the handler.
// Paths that no action matches go on to the app.
export function createApi({
  controllers,
  users,
  adapter: explicitAdapter,
  normalizePaths = true,
  onError = logError
}: CreateApiOptions) {
  const app = new Hono<DitoEnv>()
  const routeShapes = new Set<string>()
  const definitions = (

      isArray(controllers)
        ? controllers
        : Object.values(controllers).filter(hasPath)

  ).flatMap(definition => flattenControllers(definition))
  // Derive the API's adapter from its model controllers (or `users` when there
  // are no model controllers), and refuse to mix adapters across controllers:
  const adapters = new Set<ApiAdapter>()
  if (explicitAdapter) adapters.add(explicitAdapter)
  for (const definition of definitions) {
    const controllerAdapter = getControllerAdapter(definition)
    if (controllerAdapter) adapters.add(controllerAdapter)
  }
  if (adapters.size > 1) {
    throw new Error(
      'Unable to mix multiple adapters in one API: mount a separate ' +
      '`createApi()` for each adapter.'
    )
  }
  const adapter: ApiAdapter = (
    [...adapters][0] ??
    (users && getControllerAdapter(users)) ?? {}
  )
  // Runs on the actions only, so that APIs routed at `/api` and `/api/admin`
  // don't run each other's middleware, in any order.
  const setup: Middleware[] = [
    wrapThrownValues,
    contextStorage(),
    ...asArray(users?.middleware),
    async (c, next) => {
      const callbacks: Callback[] = []
      callbacksByContext.set(c, callbacks)
      c.set('onError', onError)
      if (adapter.connect) c.set('database', await adapter.connect(c))
      const user = (await users?.getUser(c)) ?? null
      c.set('user', user)
      // Only the id, to not log personal data:
      if (user && c.var.logger) {
        c.set('logger', c.var.logger.child({ user: { id: user.id } }))
      }
      // Pages of the admin belong to one user, while another tab can log in as
      // another one. With 401, the admin fetches the user and notices:
      const pageUserId = c.req.header(userHeader)
      if (user && pageUserId && pageUserId !== encodeURIComponent(user.id)) {
        throw new HttpError(401, 'Another user is logged in.')
      }
      await next()
      // Work that outlives the request runs its later callbacks at once:
      callbacksByContext.delete(c)
      // By now the transaction has committed, or `c.error` is set and it has
      // rolled back.
      if (!c.error) {
        for (const callback of callbacks) {
          try {
            await callback()
          } catch (error) {
            await onError(createRequestContext(c, { error: toError(error) }))
          }
        }
      }
    }
  ]
  // Every action needs `authorize`, so that no route is public by omission.
  // Collect the actions without it to name them all in one error:
  const unauthorized: string[] = []
  const routes = definitions.flatMap(definition =>
    resolveController(definition).flatMap(action => {
      const { key, authorize, transacted } = action
      const where = `'${key}' in '${definition.path}'`
      if (authorize === undefined) {
        unauthorized.push(where)
        return []
      }
      // Without `users`, there is no user whose roles could match.
      if (!users && asArray(authorize).some(isString)) {
        throw new Error(
          `Unable to check the roles of ${where} without \`users\`.`
        )
      }
      if (transacted && !adapter.transact) {
        throw new Error(
          `Unable to run ${where} in a transaction: the adapter has no ` +
          '`transact`.'
        )
      }
      const rawPath = `/${
        [definition.path, action.path].filter(Boolean).join('/')
      }`
      return {
        action: { ...action, authorize },
        path: normalizePaths ? normalizeRoutePath(rawPath) : rawPath
      }
    })
  )
  if (unauthorized.length) {
    throw new Error(
      `Invalid actions without \`authorize\`: ${unauthorized.join(', ')}.`
    )
  }
  // Hono runs the first route that matches, so static segments go before
  // parameters, also across controllers: `get subscribe` before `get :id`.
  routes.sort((a, b) => compareRanks(rank(a.path), rank(b.path)))
  for (const { action, path } of routes) {
    const method = action.verb.toUpperCase()
    const shape = `${method} ${getRouteShape(path)}`
    if (routeShapes.has(shape)) {
      throw new Error(`Unable to route '${method} ${path}' twice.`)
    }
    routeShapes.add(shape)
    const handlers: Middleware[] = [
      // Set the action first, so that request logs cover failures of `setup`.
      async (c, next) => {
        c.set('action', action.key)
        await next()
      },
      ...setup,
      ...getMiddleware(action, adapter.transact),
      async c => respond(c, action)
    ]
    app.on(method, path, ...(handlers as [Middleware]))
  }
  app.onError(createErrorHandler({ onError, toHttpError: adapter.toHttpError }))
  return app
}

// Authorize, validate the query and the data, open the transaction, and run
// the action's `middleware`, in this order.
function getMiddleware(
  action: ResolvedAction & { authorize: Authorize },
  transact: Transact | undefined
): Middleware[] {
  const { authorize, query, data, verb } = action
  const middleware: Middleware[] = []
  if (authorize !== true) {
    middleware.push(async (c, next) => {
      if (!(await isAuthorized(createRequestContext(c), authorize))) {
        throw new HttpError(c.var.user ? 403 : 401)
      }
      await next()
    })
  }
  if (query) middleware.push(validate('query', query))
  if (data) middleware.push(validate('json', data))
  // A write reads its body here, so invalid JSON fails before the transaction
  // starts.
  if (verb !== 'get') {
    middleware.push(async (c: DitoContext, next) => {
      c.set('data', data ? c.req.valid('json') : await readBody(c))
      await next()
    })
  }
  if (transact && (action.transacted ?? verb !== 'get')) {
    // Hono handles errors where they are thrown, and `next()` resolves with
    // `c.error` set. Throwing it again rolls the transaction back.
    middleware.push(async (c, next) => {
      try {
        await transact(c, async () => {
          await next()
          if (c.error) throw c.error
        })
      } catch (error) {
        if (error !== c.error) throw error
      }
    })
  }
  return [...middleware, ...action.middleware]
}

type Callback = () => unknown

// The callbacks of `afterCommit()`, by the context of their request.
const callbacksByContext = new WeakMap<Context, Callback[]>()

// Run `fn` once the request succeeds, after its transaction commits and before
// the response goes out. Errors of `fn` go to `onError`. Outside of an API's
// request, and once its callbacks ran, run `fn` at once.
export async function afterCommit(fn: Callback): Promise<void> {
  const context = tryGetContext<DitoEnv>()
  const callbacks = context && callbacksByContext.get(context)
  if (callbacks) {
    callbacks.push(fn)
  } else {
    await fn()
  }
}

// Shared with `createAdmin()`. A function lets the user in only by returning
// `true`.
export async function isAuthorized(
  context: RequestContext,
  authorize: Authorize
) {
  if (isBoolean(authorize)) {
    return authorize
  } else {
    const { user } = context
    const values = asArray(authorize)
    if (values.some(role => isString(role) && user?.roles?.includes(role))) {
      return true
    }
    for (const value of values) {
      if (isFunction(value) && (await value(context)) === true) return true
    }
    return false
  }
}

function validate(target: 'query' | 'json', schema: z.ZodType): Middleware {
  return async (c, next) => {
    const { data, error } = await schema.safeParseAsync(
      target === 'query'
        ? convertQuery(schema, c.req.queries())
        : await readBody(c)
    )
    if (error) {
      throw createValidationError(
        error.issues,
        target === 'query' ? queryValidation : bodyValidation
      )
    }
    c.req.addValidatedData(target, data as object)
    await next()
  }
}

async function respond(c: DitoContext, action: ResolvedAction) {
  const context = createRequestContext(c, {
    query: action.query ? c.req.valid('query') : c.req.query()
  })
  const result = await action.run(context)
  if (result instanceof Response) {
    return addHeaders(c, result)
  } else if (result === undefined) {
    // Hono keeps the status of `c.status()` private, and it is 200 without one:
    const { status } = c.newResponse(null)
    return c.body(null, (status === 200 ? 204 : status) as never)
  }
  return c.json(result as never)
}

// Hono drops the headers of `c.header()` when it runs before `c.res` exists.
// Responses of `c.redirect()` hold them already, and a response's own win.
function addHeaders(c: DitoContext, response: Response) {
  const cookies = response.headers.getSetCookie()
  const added = [...c.newResponse(null).headers].filter(([name, value]) =>
    name === 'set-cookie'
      ? !cookies.includes(value)
      : !response.headers.has(name)
  )
  if (added.length) {
    // The headers of some responses, such as `Response.redirect()`, are
    // immutable.
    const copy = new Response(response.body, response)
    for (const [name, value] of added) copy.headers.append(name, value)
    return copy
  } else {
    return response
  }
}

async function readBody(c: Context) {
  const type = c.req.header('Content-Type')
  // As Hono's validator does, which reads no JSON without a type.
  if (!type) return {}
  // Bodies of other types stay unread, for the handler.
  if (!/^application\/([\w.-]+\+)?json\b/i.test(type)) return undefined
  const text = await c.req.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(400, 'The body is invalid JSON.')
  }
}

// The controller and those below it, with their whole paths:
function flattenControllers(
  { controllers = [], ...definition }: ControllerDefinition<any>,
  parentPath?: string
): ControllerDefinition<any>[] {
  const path = parentPath ? `${parentPath}/${definition.path}` : definition.path
  return [
    { ...definition, path },
    ...controllers.flatMap(controller => flattenControllers(controller, path))
  ]
}

// Tell controllers from the other exports of a module.
function hasPath(value: unknown): value is ControllerDefinition<any> {
  return isPlainObject(value) && isString(value.path)
}

function normalizeRoutePath(path: string) {
  return path
    .split('/')
    .map(segment =>
      segment.startsWith(':') || segment === '*' ? segment : hyphenate(segment)
    )
    .join('/')
}

function getRouteShape(path: string) {
  // Leave out the names of parameters, so that routes that match the same
  // requests have the same shape:
  return path
    .split('/')
    .map(segment => segment.replace(/^:[^{]*/, ':'))
    .join('/')
}

// Rank segments by how much they match: 0 for static ones, 1 for parameters
// with a pattern, 2 for plain parameters, and 3 for wildcards and patterns
// that match any text, such as `:path{.+}`.
function rank(path: string) {
  return path.split('/').map(segment =>
    segment === '*' || /^:.*\{\.[+*]\}$/.test(segment)
      ? 3
      : segment[0] === ':'
        ? segment.includes('{')
          ? 1
          : 2
        : 0
  )
}

function compareRanks(a: number[], b: number[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!
  }
  return b.length - a.length
}
