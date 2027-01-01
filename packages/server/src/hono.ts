import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { csrf } from 'hono/csrf'
import { RETAINED_304_HEADERS, etag } from 'hono/etag'
import { secureHeaders } from 'hono/secure-headers'
import { parseFileSize } from '@ditojs/utils'
import {
  HttpError,
  createErrorHandler,
  notFound,
  wrapThrownValues
} from './errors.ts'
import type { DitoEnv, DitoVariables, ReportError } from './types.ts'

// `false`, `true` for the defaults of the middleware, or its options:
type Option<T extends (...args: any[]) => unknown> =
  | boolean
  | NonNullable<Parameters<T>[0]>

interface HonoMiddlewareOptions {
  // On by default. It only checks requests with `Origin`: browsers send it,
  // and an attack needs a browser.
  csrf?: Option<typeof csrf>
  // On by default.
  secureHeaders?: Option<typeof secureHeaders>
  // Off by default.
  cors?: Option<typeof cors>
  // Off by default.
  etag?: Option<typeof etag>
  // 1 MB by default, with `maxSize` in bytes or as a string with a unit, such
  // as `'5mb'`. Multipart bodies, such as uploads, have no limit.
  bodyLimit?: boolean | BodyLimitOptions
}

type BodyLimitOptions = Partial<
  Omit<Parameters<typeof bodyLimit>[0], 'maxSize'> & {
    maxSize: number | string
  }
>

const defaultBodyLimit = 1024 * 1024

// The headers of the records of model controllers:
const versionHeader = 'Dito-Record-Version'
const recordGraphHeader = 'Dito-Record-Graph'
// The id of the user that a page of the admin belongs to:
export const userHeader = 'Dito-User'

// Hono's `etag()` drops headers outside `RETAINED_304_HEADERS` on 304
// responses, which would strip the CORS headers that `cors()` set earlier:
const retained304Headers = [
  ...RETAINED_304_HEADERS,
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-expose-headers'
]

const rejectLargeBody = () => {
  throw new HttpError(413)
}

// Hono's standard middleware.
export function createHonoMiddleware({
  csrf: csrfOptions = true,
  secureHeaders: secureHeadersOptions = true,
  cors: corsOptions = false,
  etag: etagOptions = false,
  bodyLimit: bodyLimitOptions = true
}: HonoMiddlewareOptions = {}) {
  const getOptions = <T>(value: true | T) =>
    value === true ? undefined : value
  const middleware: MiddlewareHandler[] = []
  if (secureHeadersOptions) {
    middleware.push(secureHeaders(getOptions(secureHeadersOptions)))
  }
  if (corsOptions) {
    const {
      exposeHeaders = [],
      allowHeaders,
      ...options
    } = getOptions(corsOptions) ?? {}
    // Browsers reject credentials with `Access-Control-Allow-Origin: *`:
    if (options.credentials && (options.origin ?? '*') === '*') {
      throw new Error(
        `Unable to allow credentials for any origin: set 'cors.origin' to the allowed origins.`
      )
    }
    // Admins on other origins read the versions and graphs of records, and
    // send the versions and their user. Without a list of allowed headers,
    // all requested headers are allowed:
    middleware.push(
      cors({
        ...options,
        exposeHeaders: [versionHeader, recordGraphHeader, ...exposeHeaders],
        ...(allowHeaders && {
          allowHeaders: [versionHeader, userHeader, ...allowHeaders]
        })
      })
    )
  }
  if (etagOptions) {
    const { retainedHeaders = [], ...options } = getOptions(etagOptions) ?? {}
    middleware.push(
      etag({
        ...options,
        retainedHeaders: [...retained304Headers, ...retainedHeaders]
      })
    )
  }
  // `csrf()` and `bodyLimit()` run last, so that their responses have the
  // headers of `secureHeaders()` and `cors()`.
  if (csrfOptions) {
    const check = csrf(getOptions(csrfOptions))
    middleware.push((c, next) =>
      c.req.header('Origin') ? check(c, next) : next()
    )
  }
  if (bodyLimitOptions) {
    const { maxSize: size = defaultBodyLimit, onError = rejectLargeBody } = (
      getOptions(bodyLimitOptions) ?? {}
    )
    const maxSize = parseFileSize(size)
    const limit = bodyLimit({ maxSize, onError })
    middleware.push(async (c, next) => {
      const length = c.req.header('Content-Length')
      // `bodyLimit()` reads `c.req.raw.body`, after which `@hono/node-server`
      // resets keep-alive connections of unread bodies, failing their next
      // request. So only bodies of an unknown size go through it. It replaces
      // the request by a copy, which has the internal URL again.
      const { url } = c.req.raw
      return /^multipart\//i.test(c.req.header('Content-Type') ?? '')
        ? next()
        : length === undefined
          ? limit(c, () => {
              setRequestUrl(c.req.raw, url)
              return next()
            })
          : Number(length) > maxSize
            ? onError(c)
            : next()
    })
  }
  return middleware
}

export interface CreateHonoOptions extends HonoMiddlewareOptions {
  // The number of trusted reverse proxies, and `true` for one. None by default.
  proxy?: boolean | number
  // As in `createApi()`, for the errors outside of APIs.
  onError?: ReportError
  // Logs the requests of APIs, and gives the handlers of each request a
  // `logger` that adds the id of the request, such as the logger of the
  // application.
  logger?: NonNullable<DitoVariables['logger']>
  // Runs after forwarded headers are read, before standard middleware.
  middleware?: MiddlewareHandler[]
}

// The Hono app that routes the APIs with `hono.route()`. It has Dito's JSON
// errors, also for unknown paths. It reads the forwarded headers before the
// standard middleware, as `csrf()` compares the origin with the public URL.
export function createHono({
  proxy = false,
  onError,
  logger,
  middleware = [],
  ...options
}: CreateHonoOptions = {}) {
  // Paths with a trailing slash match the routes without one.
  const hono = new Hono({ strict: false })
  hono.onError(createErrorHandler({ onError }))
  hono.notFound(notFound)
  hono.use(
    wrapThrownValues,
    ...(logger ? [createLoggerMiddleware(logger)] : []),
    createForwardedMiddleware(proxy),
    ...middleware,
    ...createHonoMiddleware(options)
  )
  return hono
}

function createLoggerMiddleware(
  logger: NonNullable<DitoVariables['logger']>
): MiddlewareHandler<DitoEnv> {
  return async (c, next) => {
    const start = performance.now()
    const requestId = crypto.randomUUID()
    const requestLogger = logger.child({ requestId })
    c.set('logger', requestLogger)
    // Send the id along, so that reports of problems can name it:
    c.header('X-Request-Id', requestId)
    await next()
    // Only log the requests of APIs and the failed ones, not those of files:
    const { action, user } = c.var
    const { status } = c.res
    if (action !== undefined || status >= 400) {
      // Leave out the query, as tokens travel in it:
      const { method, path } = c.req
      const durationMs = Math.round(performance.now() - start)
      // Hono decodes the path. Encode its control characters and line breaks
      // again, so that each request stays on one line:
      const escapedPath = path.replace(
        /[\p{Cc}\p{Zl}\p{Zp}]/gu,
        encodeURIComponent
      )
      requestLogger.info(
        {
          method,
          path,
          status,
          durationMs,
          // Only the id, to not log personal data:
          ...(user && { user: { id: user.id } })
        },
        `${method} ${escapedPath} ${status} ${durationMs}ms`
      )
    }
  }
}

// Read the public URL and the client's address of apps behind reverse proxies,
// with `proxy` as the number of trusted proxies, and `true` for one.
export function createForwardedMiddleware(
  proxy: boolean | number = true
): MiddlewareHandler {
  const hops = proxy === true ? 1 : proxy || 0
  return async (c, next) => {
    if (hops) {
      const request = c.req.raw
      const url = getPublicUrl(request, hops)
      // A copy would start to read the body, after which Node resets keep-alive
      // connections of bodies that the app leaves unread.
      setRequestUrl(request, url)
      // Some proxies add the port, and brackets around IPv6 addresses:
      const address = getForwardedValue(
        request,
        'X-Forwarded-For',
        hops
      )?.replace(/^\[(.*)\](:\d+)?$|^([\d.]+):\d+$/, '$1$3')
      if (address) c.set('clientAddress', address)
    }
    await next()
  }
}

// The client's address: the one of `X-Forwarded-For` with the `proxy` option of
// `createHono()`, else the one of the socket, as `@hono/node-server` passes it.
export function getClientAddress(c: Context): string | undefined {
  return c.var.clientAddress ?? c.env?.incoming?.socket.remoteAddress
}

// Each proxy adds its value on the right, so the first trusted proxy's is the
// one `hops` from the right. Values further left come from the client.
function getForwardedValue(request: Request, name: string, hops: number) {
  const values = (request.headers.get(name) ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
  return values[Math.max(values.length - hops, 0)]
}

function getPublicUrl(request: Request, hops: number) {
  const proto = getForwardedValue(request, 'X-Forwarded-Proto', hops)
  const host = getForwardedValue(request, 'X-Forwarded-Host', hops)
  const url = new URL(request.url)
  // Take only `http` and `https`, and a plain host with an optional port:
  if (proto && /^https?$/i.test(proto)) url.protocol = proto
  if (host && /^([\w.-]+|\[[\da-f:.]+\])(:\d+)?$/i.test(host)) {
    // Setting `host` without a port keeps the current one.
    url.port = ''
    url.host = host
  }
  return url.href
}

function setRequestUrl(request: Request, url: string) {
  if (url !== request.url) {
    Object.defineProperty(request, 'url', { value: url })
  }
}
