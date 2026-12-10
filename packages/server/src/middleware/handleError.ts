import { ResponseError } from '../errors/index.ts'
import type { Context, Next } from '../types.ts'

export function handleError({ exposeMessages = false } = {}) {
  return async (ctx: Context, next: Next) => {
    try {
      await next()
    } catch (err: any) {
      // Middleware throws errors of any kind:
      ctx.body = undefined
      ctx.status = err.status || 500
      // If the browser accepts json, return a JSON representation of the
      // error. But don't do so if the request actually went to js file.
      if (ctx.accepts('json') && !ctx.request.path.endsWith('.js')) {
        // Format error as JSON. Only response errors, client errors and errors
        // marked as exposed, e.g. by Koa's `ctx.throw()`, are meant for the
        // client:
        const isExposed = (
          exposeMessages ||
          (err.expose ?? (err instanceof ResponseError || err.status < 500))
        )
        ctx.body =
          isExposed && err instanceof ResponseError
            ? err.toJSON()
            : {
                message: (isExposed && err.message) || 'An error has occurred.'
              }
      } else {
        // TODO: Consider handling html and xml responses also, see:
        // https://github.com/strongloop/strong-error-handler/blob/master/lib/send-html.js
        // https://github.com/strongloop/strong-error-handler/blob/master/lib/send-xml.js
        // https://github.com/strongloop/strong-error-handler/blob/master/views/default-error.ejs
      }
      ctx.app.emit('error', err, ctx)
    }
  }
}
