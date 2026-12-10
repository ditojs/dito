/*
 * Middleware inspired by 'koa-logger'. Adapted and extended to our needs.
 */
import { pipeline } from 'stream'
import bytes from 'bytes'
import pico from 'picocolors'
import Counter from 'passthrough-counter'
import type { Context, Next } from '../types.ts'

export function logRequests({
  ignoreUrlPattern
}: { ignoreUrlPattern?: RegExp } = {}) {
  return async (ctx: Context, next: Next) => {
    // Requests that servers receive always have a url:
    if (ignoreUrlPattern && ctx.req.url!.match(ignoreUrlPattern)) {
      return next()
    }
    // request
    const start = performance.now()

    logRequest(ctx)

    try {
      await next()
    } catch (err) {
      // Thrown errors may carry the status of the response:
      logResponse({ ctx, start, err: err as Error & { status?: number } })
      throw err
    }

    // Calculate the length of a streaming response by intercepting the stream
    // with a counter. Only necessary if a content-length header is currently
    // not set.
    // Response bodies can be of any kind, streams among them:
    const {
      body,
      response: { length }
    }: { body: any; response: { length?: number } } = ctx

    let counter: Counter | undefined
    if (length == null && body?.readable) {
      counter = new Counter()
      // Use `pipeline()` so that errors of the original stream destroy the
      // counter, which Koa then handles as errors of the response body.
      ctx.body = pipeline(body, counter, () => {})
    }

    // Log when the response is finished or closed, whichever happens first.
    const { res } = ctx

    const onfinish = done.bind(null, 'finish')
    const onclose = done.bind(null, 'close')

    res.once('finish', onfinish)
    res.once('close', onclose)

    function done(_event: string) {
      res.removeListener('finish', onfinish)
      res.removeListener('close', onclose)
      logResponse({ ctx, start, length: counter ? counter.length : length })
    }
  }
}

function logRequest(ctx: Context) {
  const logger = ctx.logger?.child({ name: 'http' })
  if (logger?.isLevelEnabled('trace')) {
    logger.trace(
      { req: ctx.req },
      `${
        pico.gray('<--')
      } ${
        pico.bold(ctx.method)
      } ${
        pico.gray(ctx.path)
      }`
    )
  }
}

function logResponse({
  ctx,
  start,
  length,
  err
}: {
  ctx: Context
  start: number
  length?: number
  err?: Error & { status?: number }
}) {
  const logger = ctx.logger?.child({ name: 'http' })
  const level = err ? 'warn' : 'info'
  if (logger?.isLevelEnabled(level)) {
    // Get the status code of the response
    const status = err
      ? err.status || 500
      : ctx.status || 404

    // Set the color of the status code;
    const statusRange = (status / 100) | 0
    const statusColor = colorCodes[statusRange] || colorCodes[0]

    // Get the human readable response length
    // `bytes()` only returns `null` for values that aren't finite numbers:
    const formattedLength = [204, 205, 304].includes(status)
      ? ''
      : length == null
        ? '-'
        : bytes(length)!.toLowerCase()

    const formattedTime = formatTime(start)

    logger[level](
      { req: ctx.req, res: ctx.res },
      `${
        pico.bold(ctx.method)
      } ${
        pico.gray(ctx.path)
      } ${
        pico[statusColor](status)
      } ${
        pico.gray(formattedTime)
      } ${
        pico.gray(formattedLength)
      }`
    )
  }
}

function formatTime(start: number) {
  const delta = performance.now() - start
  return delta < 10000
    ? +delta.toFixed(2) + 'ms'
    : +(delta / 1000).toFixed(2) + 's'
}

const colorCodes: Record<
  number,
  'magenta' | 'red' | 'yellow' | 'cyan' | 'green'
> = {
  7: 'magenta',
  5: 'red',
  4: 'yellow',
  3: 'cyan',
  2: 'green',
  1: 'green',
  0: 'yellow'
}
